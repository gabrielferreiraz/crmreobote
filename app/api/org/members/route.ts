import { isValidArea, type AreaValue } from "@/lib/areas";
import { canonicalModel } from "@/lib/phone-devices/models";
import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/require-role";
import { runWithTenant } from "@/lib/tenant-context";
import { logAudit } from "@/lib/audit-log";
import { getClientIp } from "@/lib/rate-limit";
import { getUserOrganizationIds, EMAIL_BELONGS_TO_OTHER_ORG_MESSAGE } from "@/lib/org-membership-guard";
import { initialAcademyOnboardingState } from "@/lib/academy-onboarding";
import { parsePhone } from "@/lib/phone-normalize";
import { listDevices } from "@/lib/phone-devices/server";
import { planLine, type LinePlan } from "@/lib/phone-devices/line-transfer";
import { effectiveStatus, STATUS_LABELS, type DeviceRow } from "@/lib/phone-devices/types";
import { encryptCredential } from "@/lib/security/credential-crypto";
import { sendPushToUser } from "@/lib/push";
import { enqueueWebhookEvent, buildMemberWebhookPayload } from "@/lib/webhooks/enqueue";

export const dynamic = "force-dynamic";

export async function GET() {
  const access = await requireRole(["OWNER", "MANAGER"]);
  if (!access.ok) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });

  return runWithTenant(access.organizationId, async () => {
    const members = await prisma.organizationUser.findMany({
      where: { organizationId: access.organizationId },
      orderBy: { createdAt: "asc" },
      include: { user: { select: { id: true, name: true, email: true } } },
    });

    return NextResponse.json(members);
  });
}

export async function POST(req: Request) {
  const access = await requireRole(["OWNER", "MANAGER", "SUPERVISOR", "MEMBER"]);
  if (!access.ok) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });
  // Só o Dono cria usuário. O RH apenas inativa/reativa e corrige dados (ver PATCH em [userId]).
  const asRh = access.role !== "OWNER";
  if (asRh) {
    return NextResponse.json({ error: "Sem permissão" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  }
  const { name, email, role, area, password, academyRequired, gmail, gmailPassword, phoneModel, phoneNumber, imei, deviceIds } = body as {
    name?: string;
    email?: string;
    role?: "OWNER" | "MANAGER" | "SUPERVISOR" | "MEMBER";
    area?: AreaValue;
    password?: string;
    academyRequired?: boolean;
    /** Opcionais: cadastram, junto do usuário, o Gmail e o celular dele (Celulares e Tablets). */
    gmail?: string;
    gmailPassword?: string;
    phoneModel?: string;
    /** Se já estiver num aparelho disponível, passa para a pessoa criada (ver lib/phone-devices/line-transfer.ts). */
    phoneNumber?: string;
    imei?: string;
    /** Aparelhos (celular e/ou tablet) já no estoque e disponíveis — passam direto para a pessoa criada. */
    deviceIds?: string[];
  };

  // Só o Dono cria usuário — não é só "quem pode convidar com qual papel"
  // (isso já era restrito abaixo), é a própria senha: a pessoa criada nunca
  // define a senha dela, só o Dono, na hora da criação (nunca mais gerada
  // pelo sistema, ver validação de `password` abaixo). Gerente não tem mais
  // esse botão na UI (ver members-table.tsx) — reforça aqui pra não
  // depender só do frontend escondendo o botão.
  if (typeof email !== "string" || !email.trim() || typeof role !== "string" || !role) {
    return NextResponse.json({ error: "email e role são obrigatórios" }, { status: 400 });
  }
  if (!["OWNER", "MANAGER", "SUPERVISOR", "MEMBER"].includes(role)) {
    return NextResponse.json({ error: "role inválido" }, { status: 400 });
  }
  if (asRh && role !== "MEMBER") {
    return NextResponse.json({ error: "O RH só pode cadastrar usuários com papel Membro" }, { status: 403 });
  }
  if (area !== undefined && !isValidArea(area)) {
    return NextResponse.json({ error: "area inválida" }, { status: 400 });
  }
  if (name !== undefined && typeof name !== "string") {
    return NextResponse.json({ error: "Nome inválido" }, { status: 400 });
  }
  if (password !== undefined && typeof password !== "string") {
    return NextResponse.json({ error: "Senha inválida" }, { status: 400 });
  }
  if (academyRequired !== undefined && typeof academyRequired !== "boolean") {
    return NextResponse.json({ error: "Opção da Academy inválida" }, { status: 400 });
  }

  const normalizedEmail = email.trim().toLowerCase();

  if (deviceIds !== undefined && (!Array.isArray(deviceIds) || deviceIds.length > 5 || deviceIds.some((x) => typeof x !== "string"))) {
    return NextResponse.json({ error: "Aparelho inválido" }, { status: 400 });
  }
  for (const v of [gmail, gmailPassword, phoneModel, phoneNumber, imei]) {
    if (v !== undefined && typeof v !== "string") return NextResponse.json({ error: "Dados do celular inválidos" }, { status: 400 });
  }
  const gmailValue = gmail?.trim().toLowerCase() || null;
  const phoneModelValue = phoneModel?.trim() ? canonicalModel(phoneModel.slice(0, 120)) : null;
  const imeiValue = imei?.replace(/\s|-/g, "") || null;
  if (gmailValue && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(gmailValue)) {
    return NextResponse.json({ error: "Gmail inválido" }, { status: 400 });
  }
  if (imeiValue && !/^\d{14,17}$/.test(imeiValue)) {
    return NextResponse.json({ error: "IMEI deve ter de 14 a 17 números" }, { status: 400 });
  }
  if (imeiValue && !phoneModelValue) {
    return NextResponse.json({ error: "Informe o modelo do celular junto com o IMEI" }, { status: 400 });
  }

  const parsedNumber = parsePhone(phoneNumber, "phone");
  if (!parsedNumber.ok) return NextResponse.json({ error: parsedNumber.message }, { status: 400 });
  if (parsedNumber.phone?.kind === "OTHER") {
    return NextResponse.json({ error: "Número do celular inválido. Informe com DDD." }, { status: 400 });
  }
  const numberValue = parsedNumber.phone;

  // Cifra antes de criar qualquer coisa: sem a chave no servidor, o cadastro nem começa.
  if (gmailPassword && gmailPassword.length > 200) {
    return NextResponse.json({ error: "Senha do Gmail longa demais" }, { status: 400 });
  }
  let gmailPasswordEnc: string | null = null;
  if (gmailValue && gmailPassword) {
    try {
      gmailPasswordEnc = encryptCredential(gmailPassword);
    } catch {
      return NextResponse.json({ error: "Criptografia não configurada no servidor (CREDENTIALS_ENCRYPTION_KEY)." }, { status: 503 });
    }
  }

  return runWithTenant(access.organizationId, async () => {
    // Aparelho escolhido da lista de disponíveis: confere ANTES de criar o usuário.
    const chosenDevices: { id: string; status: DeviceRow["status"]; fillLine?: string }[] = [];
    for (const id of new Set(deviceIds ?? [])) {
      const d = await prisma.phoneDevice.findFirst({
        where: { id, organizationId: access.organizationId },
        select: { id: true, status: true, holderMemberId: true, holderName: true },
      });
      if (!d || effectiveStatus(d) !== "DISPONIVEL") {
        return NextResponse.json({ error: "Um dos aparelhos não está mais disponível. Atualize a lista e escolha de novo." }, { status: 409 });
      }
      chosenDevices.push({ id: d.id, status: d.status });
    }
    // Também antes de criar qualquer coisa: número em uso barra o cadastro inteiro.
    let linePlan: LinePlan<DeviceRow> | null = null;
    if (numberValue && chosenDevices.length === 0) {
      linePlan = planLine(await listDevices(access.organizationId), numberValue.normalized, phoneModelValue, imeiValue);
      if (linePlan.kind === "BLOCKED") {
        const d = linePlan.device;
        const holder = d.holder ? `${d.holder.name}${d.holder.active ? "" : " (inativo)"}` : d.holderName;
        return NextResponse.json(
          { error: `Esse número não está disponível: ${d.model}, ${STATUS_LABELS[effectiveStatus(d)]}${holder ? `, com ${holder}` : ""}. Libere em Celulares e Tablets antes.` },
          { status: 409 },
        );
      }
      if (linePlan.kind === "NEW" && !phoneModelValue) {
        return NextResponse.json({ error: "Esse número ainda não está cadastrado. Informe também o modelo do celular." }, { status: 400 });
      }
    }
    // Antes de criar qualquer coisa: IMEI repetido derrubaria o cadastro do celular com o usuário já criado.
    if (imeiValue && chosenDevices.length === 0) {
      const dup = await prisma.phoneDevice.findFirst({
        where: {
          organizationId: access.organizationId,
          OR: [{ imei1: imeiValue }, { imei2: imeiValue }],
          ...(linePlan?.kind === "ASSIGN" ? { id: { not: linePlan.device.id } } : {}),
        },
        select: { id: true, type: true, model: true, status: true, holderMemberId: true, holderName: true, line1: true },
      });
      if (dup) {
        if (dup.type === "CELULAR" && effectiveStatus(dup) === "DISPONIVEL" && linePlan?.kind !== "ASSIGN") {
          // O aparelho já existe e está livre (ex.: consultor inativado): passa para esta pessoa em vez de recusar.
          chosenDevices.push({
            id: dup.id,
            status: dup.status,
            // Número digitado que ainda não existe em lugar nenhum entra no aparelho se ele estiver sem linha.
            ...(linePlan?.kind === "NEW" && numberValue && !dup.line1 ? { fillLine: numberValue.display } : {}),
          });
        } else {
          const holder = dup.holderMemberId
            ? await prisma.organizationUser.findUnique({ where: { id: dup.holderMemberId }, select: { active: true, user: { select: { name: true } } } })
            : null;
          const who = holder ? `${holder.user.name}${holder.active ? "" : " (inativo)"}` : dup.holderName;
          return NextResponse.json(
            { error: `Esse IMEI já está cadastrado: ${dup.model}, ${STATUS_LABELS[effectiveStatus(dup)]}${who ? `, com ${who}` : ""}. ${who ? "Libere em Celulares e Tablets antes." : ""}`.trim() },
            { status: 409 },
          );
        }
      }
    }
    let user = await prisma.user.findUnique({ where: { email: normalizedEmail } });

    if (user) {
      // Conta que já pertence a OUTRA organização nunca é anexada aqui: o Dono
      // desta organização passaria a poder trocar a senha global dela e entrar
      // no lugar da pessoa (ver lib/org-membership-guard.ts). Conta sem nenhuma
      // filiação (ex.: consultor removido que volta) pode ser reaproveitada.
      const otherOrgs = (await getUserOrganizationIds(user.id)).filter((id) => id !== access.organizationId);
      if (otherOrgs.length > 0) {
        return NextResponse.json({ error: EMAIL_BELONGS_TO_OTHER_ORG_MESSAGE }, { status: 409 });
      }
      const existingMembership = await prisma.organizationUser.findUnique({
        where: { organizationId_userId: { organizationId: access.organizationId, userId: user.id } },
      });
      if (existingMembership) {
        return NextResponse.json({ error: "Usuário já faz parte da organização" }, { status: 409 });
      }
      // E-mail já é de um usuário existente (de outra organização, ou
      // convidado antes e removido) — a senha dele já existe, não é criada
      // agora, então `password` (se veio) é ignorado de propósito aqui.
    } else {
      if (!name) return NextResponse.json({ error: "Nome é obrigatório para novo usuário" }, { status: 400 });
      // Mesmo mínimo de PasswordInput/"Trocar senha" (ver reset-password/route.ts)
      // — a senha É o que o Dono digitou no formulário, nunca gerada aqui.
      if (!password || password.length < 8) {
        return NextResponse.json({ error: "Senha é obrigatória (mínimo 8 caracteres)" }, { status: 400 });
      }
      const hashedPassword = await bcrypt.hash(password, 10);
      user = await prisma.user.create({ data: { name, email: normalizedEmail, password: hashedPassword, acceptedTerm: false, acceptedTermAt: null } });
    }

    const membershipArea = area ?? "VENDAS";
    const membership = await prisma.organizationUser.create({
      data: {
        organizationId: access.organizationId,
        userId: user.id,
        role,
        area: membershipArea,
        academyOnboardingStatus: initialAcademyOnboardingState(role, membershipArea, academyRequired ?? true),
        // Consultor/Supervisor/Gerente contam pra meta por padrão (mesmo
        // @default(true) do schema); Dono é a única exceção — sócio pode
        // fechar negócio da própria Reobote, mas isso não é meta de
        // consultor (ver comentário completo em prisma/schema.prisma, campo
        // countsTowardGoal). Só a CRIAÇÃO decide isso sozinha — depois é
        // 100% manual (toggle em Configurações → Usuários).
        countsTowardGoal: role !== "OWNER",
        // Rankings da TV (ver showInPodium/showInMonthRanking no schema) —
        // pedido da diretoria: supervisor soma na meta mas fica fora do pódio
        // da TV principal; no Ranking do mês completo aparece. Dono fica fora
        // dos dois. Mesma regra de "só a criação decide sozinha".
        // Retaguarda (Administrativo, Financeiro, Pós-contemplação) não vende: já nasce fora dos rankings.
        showInPodium: membershipArea === "VENDAS" && role !== "OWNER" && role !== "SUPERVISOR",
        showInMonthRanking: membershipArea === "VENDAS" && role !== "OWNER",
      },
      include: { user: { select: { id: true, name: true, email: true, image: true } } },
    });

    let warning: string | undefined;
    const isStaffArea = membershipArea === "ADMINISTRATIVO";
    // As condições do `where` repetem a checagem: se o aparelho mudou de mãos nesse meio-tempo, não tira de ninguém.
    if (chosenDevices.length > 0) {
      for (const cd of chosenDevices) {
        const { count } = await prisma.phoneDevice.updateMany({
          where: { id: cd.id, organizationId: access.organizationId, status: cd.status, holderMemberId: null, holderName: null },
          data: {
            status: "EM_USO",
            holderKind: isStaffArea ? "FUNCIONARIO" : "COLABORADOR",
            ...(isStaffArea ? { context: "Administrativo" } : {}),
            holderMemberId: membership.id,
            deliveredAt: null,
            ...(cd.fillLine ? { line1: cd.fillLine } : {}),
          },
        });
        if (count === 0) warning = "Usuário criado, mas um aparelho escolhido deixou de estar disponível. Confira em Celulares e Tablets.";
      }
    } else if (linePlan?.kind === "ASSIGN") {
      const { device, fillImei } = linePlan;
      const { count } = await prisma.phoneDevice.updateMany({
        where: { id: device.id, organizationId: access.organizationId, status: device.status, holderMemberId: null, holderName: null },
        data: {
          status: "EM_USO",
          holderKind: isStaffArea ? "FUNCIONARIO" : "COLABORADOR",
          ...(isStaffArea ? { context: "Administrativo" } : {}),
          holderMemberId: membership.id,
          deliveredAt: null, // a data gravada era da entrega ao responsável anterior
          ...(fillImei ? { imei1: imeiValue } : {}),
        },
      });
      if (count === 0) warning = "Usuário criado, mas o aparelho desse número deixou de estar disponível. Confira em Celulares e Tablets.";
    } else if (phoneModelValue) {
      let line = numberValue?.display ?? null;
      if (linePlan?.kind === "MOVE") {
        const { device, field, value } = linePlan;
        const { count } = await prisma.phoneDevice.updateMany({
          where: { id: device.id, organizationId: access.organizationId, status: device.status, holderMemberId: null, holderName: null, [field]: value },
          data: { [field]: null },
        });
        line = count > 0 ? value : null;
        if (count === 0) warning = "Usuário criado, mas o número deixou de estar disponível e não foi passado. Confira em Celulares e Tablets.";
      }
      await prisma.phoneDevice.create({
        data: {
          organizationId: access.organizationId,
          type: "CELULAR",
          model: phoneModelValue,
          imei1: imeiValue,
          line1: line,
          status: "EM_USO",
          // Administrativo é funcionário (não consultor): o aparelho vai para o cartão de Funcionários.
          holderKind: isStaffArea ? "FUNCIONARIO" : "COLABORADOR",
          context: isStaffArea ? "Administrativo" : null,
          holderMemberId: membership.id,
        },
      });
    }
    if (gmailValue) {
      await prisma.memberCredential.create({
        data: { organizationId: access.organizationId, memberId: membership.id, system: "Gmail", username: gmailValue, passwordEnc: gmailPasswordEnc },
      });
    }

    // Sem número de celular cadastrado para a pessoa: deixa um lembrete no sino (tarefa) e manda push
    // para quem criou, para cadastrar o número depois em Celulares e Tablets.
    const withLine = await prisma.phoneDevice.count({ where: { organizationId: access.organizationId, holderMemberId: membership.id, line1: { not: null } } });
    let missingNumberReminder = false;
    if (withLine === 0) {
      missingNumberReminder = true;
      await prisma.task
        .create({
          data: {
            organizationId: access.organizationId,
            ownerId: access.userId,
            type: "OTHER",
            title: `Cadastrar número do celular: ${membership.user.name}`,
            description: "Usuário criado sem número de celular. Cadastre em Celulares e Tablets e conclua esta tarefa.",
            dueAt: new Date(),
          },
        })
        .catch((err) => console.error("[members] falha ao criar lembrete do número do celular", err));
    }

    await logAudit({
      organizationId: access.organizationId,
      actorUserId: access.userId,
      actorName: access.session.user.name ?? access.session.user.email ?? "?",
      action: "MEMBER_INVITED",
      targetType: "User",
      targetId: user.id,
      targetLabel: membership.user.name,
      detail: `${membership.user.name} (${membership.user.email}) · papel ${role} · área ${membershipArea}${phoneModelValue ? ` · celular ${phoneModelValue}` : ""}${numberValue && !warning ? ` · número ${numberValue.display}` : ""}${gmailValue ? " · Gmail cadastrado" : ""}`,
      ip: getClientIp(req),
    });

    buildMemberWebhookPayload({
      user: membership.user,
      role: membership.role,
      active: membership.active,
      team: null,
      createdAt: membership.createdAt,
    })
      .then((payload) => enqueueWebhookEvent(access.organizationId, "member.created", payload))
      .catch((err) => console.error("[webhooks] falha ao enfileirar member.created", err));

    if (missingNumberReminder) {
      sendPushToUser(access.userId, {
        title: "Cadastrar número do celular",
        body: `${membership.user.name} foi criado sem número de celular.`,
        url: "/celulares",
      }).catch((err) => console.error("[members] falha ao mandar push do número do celular", err));
    }

    return NextResponse.json({ membership, warning }, { status: 201 });
  });
}
