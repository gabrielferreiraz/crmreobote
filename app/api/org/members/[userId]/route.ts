import { AREA_LABELS, isValidArea, type AreaValue } from "@/lib/areas";
import { diffFields, type AuditChange } from "@/lib/audit-diff";
import { NextResponse } from "next/server";
import { prisma, prismaRaw } from "@/lib/prisma";
import { requireRole } from "@/lib/require-role";
import { getCurrentMembership } from "@/lib/current-membership";
import { deleteAvatar } from "@/lib/r2";
import { runWithTenant, setTenantOnTx } from "@/lib/tenant-context";
import { cleanupInstanceIfDisconnected } from "@/lib/whatsapp/instance-cleanup";
import { logAudit } from "@/lib/audit-log";
import { getClientIp } from "@/lib/rate-limit";
import { countActiveMemberships, countMemberships, isUserExclusiveToOrg, SHARED_ACCOUNT_MESSAGE } from "@/lib/org-membership-guard";
import {
  stateAfterManualAcademyAction,
  stateAfterMembershipChange,
  type ManualAcademyOnboardingAction,
} from "@/lib/academy-onboarding";
import { enqueueWebhookEvent, buildMemberWebhookPayload } from "@/lib/webhooks/enqueue";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  const { userId } = await params;
  const access = await requireRole(["OWNER", "MANAGER", "SUPERVISOR", "MEMBER"]);
  if (!access.ok) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  }
  // Fora o Dono, só o RH passa daqui, e só pra ativar/inativar e corrigir nome/nascimento.
  // E-mail (= login), papel, área etc. continuam só do Dono.
  const asRh = access.role !== "OWNER";
  if (asRh) {
    const RH_KEYS = ["active", "name", "birthDate"];
    const keys = Object.keys(body);
    const b = body as { active?: unknown; name?: unknown; birthDate?: unknown };
    const allowed =
      keys.length > 0 &&
      keys.every((k) => RH_KEYS.includes(k)) &&
      (b.active === undefined || typeof b.active === "boolean") &&
      (b.name === undefined || typeof b.name === "string") &&
      (b.birthDate === undefined || b.birthDate === null || typeof b.birthDate === "string");
    if (!allowed || (await getCurrentMembership())?.area !== "RECURSOS_HUMANOS") {
      return NextResponse.json({ error: "Sem permissão" }, { status: 403 });
    }
  }
  const { role, teamId, active, name, canManageProcesses, panelNichosSupervisorAccess, area, birthDate, email, countsTowardGoal, showInPodium, showInMonthRanking, academyOnboardingAction } = body as {
    role?: "OWNER" | "MANAGER" | "SUPERVISOR" | "MEMBER";
    teamId?: string | null;
    active?: boolean;
    name?: string;
    canManageProcesses?: boolean;
    /** Liga/desliga acesso de supervisor só no Painel Nichos (ver schema.prisma). */
    panelNichosSupervisorAccess?: boolean;
    area?: AreaValue;
    /** "YYYY-MM-DD" (dia civil puro, ver User.birthDate no schema) ou null pra limpar. */
    birthDate?: string | null;
    email?: string;
    /** "Conta na meta" (ver OrganizationUser.countsTowardGoal no schema). */
    countsTowardGoal?: boolean;
    /** Aparece no pódio (top 3) da TV principal / no Ranking do mês completo (ver schema). */
    showInPodium?: boolean;
    showInMonthRanking?: boolean;
    /** Ação fechada: o navegador nunca escolhe diretamente um estado do banco. */
    academyOnboardingAction?: ManualAcademyOnboardingAction;
  };

  if (role !== undefined && !["OWNER", "MANAGER", "SUPERVISOR", "MEMBER"].includes(role)) {
    return NextResponse.json({ error: "role inválido" }, { status: 400 });
  }
  if (area !== undefined && !isValidArea(area)) {
    return NextResponse.json({ error: "Área inválida" }, { status: 400 });
  }

  if (teamId !== undefined && teamId !== null && typeof teamId !== "string") {
    return NextResponse.json({ error: "Equipe inválida" }, { status: 400 });
  }
  if (name !== undefined && typeof name !== "string") {
    return NextResponse.json({ error: "Nome inválido" }, { status: 400 });
  }
  if (email !== undefined && typeof email !== "string") {
    return NextResponse.json({ error: "E-mail inválido" }, { status: 400 });
  }
  if (birthDate !== undefined && birthDate !== null && typeof birthDate !== "string") {
    return NextResponse.json({ error: "Data de nascimento inválida" }, { status: 400 });
  }

  for (const flag of [active, canManageProcesses, panelNichosSupervisorAccess, countsTowardGoal, showInPodium, showInMonthRanking]) {
    if (flag !== undefined && typeof flag !== "boolean") {
      return NextResponse.json({ error: "Opção inválida" }, { status: 400 });
    }
  }
  if (
    academyOnboardingAction !== undefined &&
    academyOnboardingAction !== "REQUIRE" &&
    academyOnboardingAction !== "EXEMPT"
  ) {
    return NextResponse.json({ error: "Ação da Academy inválida" }, { status: 400 });
  }

  if (
    !role &&
    teamId === undefined &&
    active === undefined &&
    name === undefined &&
    canManageProcesses === undefined &&
    panelNichosSupervisorAccess === undefined &&
    area === undefined &&
    birthDate === undefined &&
    email === undefined &&
    countsTowardGoal === undefined &&
    showInPodium === undefined &&
    showInMonthRanking === undefined &&
    academyOnboardingAction === undefined
  ) {
    return NextResponse.json(
      { error: "Informe ao menos uma alteração" },
      { status: 400 },
    );
  }

  if (name !== undefined && !name.trim()) {
    return NextResponse.json({ error: "Nome não pode ficar vazio" }, { status: 400 });
  }

  // Mesma checagem simples de formato usada no cadastro (ver register/page.tsx
  // e app/api/org/members/route.ts) — e-mail é o login da pessoa, não pode
  // ficar vazio nem ir sem @ pro banco.
  const normalizedEmail = email?.trim().toLowerCase();
  if (email !== undefined && (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail))) {
    return NextResponse.json({ error: "E-mail inválido" }, { status: 400 });
  }

  if (
    birthDate !== undefined &&
    birthDate !== null &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || Number.isNaN(new Date(birthDate).getTime()))
  ) {
    return NextResponse.json({ error: "Data de nascimento inválida" }, { status: 400 });
  }

  if (active === false && userId === access.userId) {
    return NextResponse.json({ error: "Você não pode desativar a si mesmo" }, { status: 400 });
  }

  return runWithTenant(access.organizationId, async () => {
    const membership = await prisma.organizationUser.findUnique({
      where: { organizationId_userId: { organizationId: access.organizationId, userId } },
    });
    if (!membership) return NextResponse.json({ error: "Membro não encontrado" }, { status: 404 });
    if (asRh && membership.role === "OWNER") {
      return NextResponse.json({ error: "Só um Dono pode alterar outro Dono" }, { status: 403 });
    }

    // Nome, e-mail (= login) e nascimento vivem em User, que é GLOBAL — só o
    // Dono da organização EXCLUSIVA da pessoa pode mudá-los (ver
    // lib/org-membership-guard.ts). Papel, equipe, meta e ranking continuam
    // livres: são da filiação, só desta organização.
    const touchesGlobalProfile = name !== undefined || email !== undefined || birthDate !== undefined;
    if (touchesGlobalProfile && !(await isUserExclusiveToOrg(userId, access.organizationId))) {
      return NextResponse.json({ error: SHARED_ACCOUNT_MESSAGE }, { status: 403 });
    }

    const losesOwnerStatus = (role && membership.role === "OWNER" && role !== "OWNER") ||
      (active === false && membership.role === "OWNER");
    if (losesOwnerStatus) {
      const ownerCount = await prisma.organizationUser.count({
        where: { organizationId: access.organizationId, role: "OWNER", active: true },
      });
      if (ownerCount <= 1) {
        return NextResponse.json(
          { error: "A organização precisa de ao menos um dono ativo" },
          { status: 409 },
        );
      }
    }

    if (teamId) {
      const team = await prisma.team.findFirst({
        where: { id: teamId, organizationId: access.organizationId },
      });
      if (!team) return NextResponse.json({ error: "Equipe inválida" }, { status: 400 });
    }

    // E-mail é o login — único no sistema inteiro, não só nesta organização
    // (User não tem organizationId, ver schema.prisma). Checa ANTES da
    // transação (mesmo padrão do POST em app/api/org/members/route.ts, que
    // já faz essa mesma busca sem runWithTenant — User é model global, RLS
    // não se aplica) pra devolver um erro claro em vez de estourar a
    // constraint única lá na escrita.
    if (normalizedEmail) {
      const existingWithEmail = await prisma.user.findUnique({ where: { email: normalizedEmail } });
      if (existingWithEmail && existingWithEmail.id !== userId) {
        return NextResponse.json({ error: "Esse e-mail já está em uso por outro usuário" }, { status: 409 });
      }
    }

    // Auditoria: como a pessoa estava ANTES (o depois vem do resultado da gravação).
    const auditBeforeUser = await prisma.user.findUnique({ where: { id: userId }, select: { name: true, email: true, birthDate: true } });
    const auditBeforeTeam = membership.teamId
      ? ((await prisma.team.findFirst({ where: { id: membership.teamId, organizationId: access.organizationId }, select: { name: true } }))?.name ?? null)
      : null;

    const clearsLeadership = (role && role !== "SUPERVISOR") || active === false;
    const clearsManagement = (role && role !== "MANAGER") || active === false;
    const nextRole = role ?? membership.role;
    const nextArea = area ?? membership.area;
    // Quem deixa Vendas para uma área de retaguarda sai dos rankings (não vende), a não ser que o pedido diga outra coisa.
    const leavesSales = membership.area === "VENDAS" && nextArea !== "VENDAS";
    const nextActive = active ?? membership.active;
    const manualAcademyState = academyOnboardingAction
      ? stateAfterManualAcademyAction(
          membership.academyOnboardingStatus,
          nextRole,
          nextArea,
          nextActive,
          academyOnboardingAction,
        )
      : undefined;
    if (academyOnboardingAction && manualAcademyState === null) {
      return NextResponse.json(
        { error: "O treinamento obrigatório só pode ser configurado para consultores ativos da área de Vendas" },
        { status: 409 },
      );
    }
    const nextAcademyOnboardingStatus = manualAcademyState ?? stateAfterMembershipChange(
      membership.academyOnboardingStatus,
      nextRole,
      nextArea,
    );

    const updated = await prismaRaw.$transaction(async (tx) => {
      await setTenantOnTx(tx, access.organizationId);

      // Nome, e-mail e data de nascimento vivem em User (compartilhado entre
      // organizações, se a pessoa fizer parte de mais de uma — ver POST em
      // app/api/org/members/route.ts, que reaproveita o User existente pelo
      // e-mail). Editar aqui muda os três em toda organização da pessoa, não
      // só nesta — aceitável no momento porque não há hoje nenhuma noção de
      // "perfil por organização". Trocar o e-mail troca o login também —
      // sessão já aberta em outro aparelho continua valendo até expirar ou
      // ser renovada (JWT, ver lib/auth.config.ts), não derruba na hora.
      const userUpdateData: { name?: string; birthDate?: Date | null; email?: string } = {};
      if (name !== undefined) userUpdateData.name = name.trim();
      if (birthDate !== undefined) userUpdateData.birthDate = birthDate ? new Date(birthDate) : null;
      if (normalizedEmail) userUpdateData.email = normalizedEmail;
      if (Object.keys(userUpdateData).length > 0) {
        await tx.user.update({ where: { id: userId }, data: userUpdateData });
      }

      const updatedMembership = await tx.organizationUser.update({
        where: { organizationId_userId: { organizationId: access.organizationId, userId } },
        data: {
          role,
          teamId,
          active,
          canManageProcesses,
          panelNichosSupervisorAccess,
          area,
          countsTowardGoal,
          showInPodium: showInPodium ?? (leavesSales ? false : undefined),
          showInMonthRanking: showInMonthRanking ?? (leavesSales ? false : undefined),
          academyOnboardingStatus:
            nextAcademyOnboardingStatus !== membership.academyOnboardingStatus
              ? nextAcademyOnboardingStatus
              : undefined,
          academyShortcutHintSeenAt:
            academyOnboardingAction && nextAcademyOnboardingStatus !== membership.academyOnboardingStatus
              ? null
              : undefined,
        },
        include: {
          user: { select: { id: true, name: true, email: true, image: true } },
          team: { select: { id: true, name: true } },
        },
      });

      // Academy credentials are kept in another system. Revoke them as soon
      // as this membership is deactivated instead of waiting for expiration.
      if (active === false && membership.active) {
        const revokedAt = new Date();
        await tx.academyAccessToken.updateMany({
          where: { organizationId: access.organizationId, userId, revokedAt: null },
          data: { revokedAt },
        });
        await tx.academyRefreshToken.updateMany({
          where: { organizationId: access.organizationId, userId, revokedAt: null },
          data: { revokedAt },
        });
      }

      if (clearsLeadership) {
        await tx.team.updateMany({
          where: { organizationId: access.organizationId, leaderId: userId },
          data: { leaderId: null },
        });
      }

      if (clearsManagement) {
        await tx.team.updateMany({
          where: { organizationId: access.organizationId, managerId: userId },
          data: { managerId: null },
        });
      }

      return updatedMembership;
    });

    if (active === false) {
      const previousKey = updated.user.image?.startsWith("avatars/") ? updated.user.image : null;
      if (previousKey) {
        await prisma.user.update({ where: { id: userId }, data: { image: null } });
        await deleteAvatar(previousKey).catch(() => {});
      }
      // Só remove aqui se já estiver desconectada — enquanto conectada, a
      // limpeza fica pro webhook/health-check pegar na próxima queda (nunca
      // derruba uma sessão que ainda está de pé só por causa da desativação).
      await cleanupInstanceIfDisconnected(access.organizationId, userId);

      // PushSubscription é por User (global, sem organizationId — ver
      // schema.prisma), então só apaga se a pessoa não tiver NENHUMA outra
      // organização ativa; senão um dono desativando alguém na Org A cortaria
      // push de negócios/tarefas dela na Org B também. countActiveMemberships
      // enxerga TODAS as organizações — a contagem daqui de dentro de
      // runWithTenant só via esta (RLS) e sempre dava 0.
      const remainingActive = await countActiveMemberships(userId);
      if (remainingActive === 0) {
        await prisma.pushSubscription.deleteMany({ where: { userId } });
      }
    }

    const actorName = access.session.user.name ?? access.session.user.email ?? "?";
    const ip = getClientIp(req);
    try {
      const auditBase = {
        organizationId: access.organizationId,
        actorUserId: access.userId,
        actorName,
        targetType: "User",
        targetId: userId,
        targetLabel: updated.user.name,
        ip,
      };
      if (area !== undefined && area !== membership.area) {
        await logAudit({
          ...auditBase,
          action: "MEMBER_AREA_CHANGED",
          detail: `${updated.user.name}: ${AREA_LABELS[membership.area as AreaValue]} → ${AREA_LABELS[area]}`,
          changes: [{ field: "area", label: "Área", from: AREA_LABELS[membership.area as AreaValue], to: AREA_LABELS[area] }],
        });
      }
      const permissionSpecs = {
        canManageProcesses: { label: "Acesso total aos Processos" },
        panelNichosSupervisorAccess: { label: "Acesso de supervisor no Painel Nichos" },
        countsTowardGoal: { label: "Conta na meta" },
        showInPodium: { label: "Aparece no pódio da TV" },
        showInMonthRanking: { label: "Aparece no ranking do mês" },
      };
      const permissionChanges = diffFields(membership as unknown as Record<string, unknown>, updated as unknown as Record<string, unknown>, permissionSpecs);
      if (permissionChanges.length > 0) {
        await logAudit({ ...auditBase, action: "MEMBER_PERMISSIONS_CHANGED", changes: permissionChanges });
      }
      if (teamId !== undefined && (teamId ?? null) !== (membership.teamId ?? null)) {
        await logAudit({
          ...auditBase,
          action: "MEMBER_TEAM_CHANGED",
          detail: `${updated.user.name}: ${auditBeforeTeam ?? "sem equipe"} → ${updated.team?.name ?? "sem equipe"}`,
          changes: [{ field: "teamId", label: "Equipe", from: auditBeforeTeam, to: updated.team?.name ?? null }] as AuditChange[],
        });
      }
      if (auditBeforeUser) {
        const profileChanges = diffFields(
          { name: auditBeforeUser.name, email: auditBeforeUser.email, birthDate: auditBeforeUser.birthDate?.toISOString().slice(0, 10) ?? null },
          {
            ...(name !== undefined ? { name: updated.user.name } : {}),
            ...(normalizedEmail ? { email: updated.user.email } : {}),
            ...(birthDate !== undefined ? { birthDate: birthDate ?? null } : {}),
          },
          { name: { label: "Nome" }, email: { label: "E-mail (login)" }, birthDate: { label: "Data de nascimento" } },
        );
        if (profileChanges.length > 0) await logAudit({ ...auditBase, action: "MEMBER_PROFILE_CHANGED", changes: profileChanges });
      }
    } catch (err) {
      console.error("[audit] falha ao registrar a alteração da pessoa", err);
    }
    if (role && role !== membership.role) {
      await logAudit({
        organizationId: access.organizationId,
        actorUserId: access.userId,
        actorName,
        action: "MEMBER_ROLE_CHANGED",
        targetType: "User",
        targetId: userId,
        detail: `${updated.user.name}: ${membership.role} → ${role}`,
        ip,
      });
    }
    if (active === false && membership.active) {
      await logAudit({
        organizationId: access.organizationId,
        actorUserId: access.userId,
        actorName,
        action: "MEMBER_DEACTIVATED",
        targetType: "User",
        targetId: userId,
        detail: updated.user.name,
        ip,
      });
      buildMemberWebhookPayload({
        user: updated.user,
        role: updated.role,
        active: updated.active,
        team: updated.team,
        createdAt: updated.createdAt,
      })
        .then((payload) => enqueueWebhookEvent(access.organizationId, "member.deactivated", payload))
        .catch((err) => console.error("[webhooks] falha ao enfileirar member.deactivated", err));
    }
    if (active === true && !membership.active) {
      await logAudit({
        organizationId: access.organizationId,
        actorUserId: access.userId,
        actorName,
        action: "MEMBER_REACTIVATED",
        targetType: "User",
        targetId: userId,
        detail: updated.user.name,
        ip,
      });
      buildMemberWebhookPayload({
        user: updated.user,
        role: updated.role,
        active: updated.active,
        team: updated.team,
        createdAt: updated.createdAt,
      })
        .then((payload) => enqueueWebhookEvent(access.organizationId, "member.activated", payload))
        .catch((err) => console.error("[webhooks] falha ao enfileirar member.activated", err));
    }
    if (academyOnboardingAction === "REQUIRE" && nextAcademyOnboardingStatus !== membership.academyOnboardingStatus) {
      await logAudit({
        organizationId: access.organizationId,
        actorUserId: access.userId,
        actorName,
        action: "ACADEMY_ONBOARDING_REQUIRED",
        targetType: "User",
        targetId: userId,
        detail: `${updated.user.name}: treinamento exigido no próximo acesso`,
        ip,
      });
    }
    if (academyOnboardingAction === "EXEMPT" && nextAcademyOnboardingStatus !== membership.academyOnboardingStatus) {
      await logAudit({
        organizationId: access.organizationId,
        actorUserId: access.userId,
        actorName,
        action: "ACADEMY_ONBOARDING_EXEMPTED",
        targetType: "User",
        targetId: userId,
        detail: `${updated.user.name}: exigência de treinamento removida`,
        ip,
      });
    }

    return NextResponse.json(updated);
  });
}

export async function DELETE(
  req: Request,
  { params }: { params: Promise<{ userId: string }> },
) {
  const { userId } = await params;

  const access = await requireRole(["OWNER"]);
  if (!access.ok) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });

  return runWithTenant(access.organizationId, async () => {
    const membership = await prisma.organizationUser.findUnique({
      where: { organizationId_userId: { organizationId: access.organizationId, userId } },
      include: { user: { select: { name: true } } },
    });
    if (!membership) return NextResponse.json({ error: "Membro não encontrado" }, { status: 404 });

    if (membership.role === "OWNER") {
      const ownerCount = await prisma.organizationUser.count({
        where: { organizationId: access.organizationId, role: "OWNER" },
      });
      if (ownerCount <= 1) {
        return NextResponse.json(
          { error: "A organização precisa de ao menos um dono" },
          { status: 409 },
        );
      }
    }

    await prismaRaw.$transaction(async (tx) => {
      await setTenantOnTx(tx, access.organizationId);

      const revokedAt = new Date();
      await tx.academyAccessToken.updateMany({
        where: { organizationId: access.organizationId, userId, revokedAt: null },
        data: { revokedAt },
      });
      await tx.academyRefreshToken.updateMany({
        where: { organizationId: access.organizationId, userId, revokedAt: null },
        data: { revokedAt },
      });

      await tx.team.updateMany({
        where: { organizationId: access.organizationId, leaderId: userId },
        data: { leaderId: null },
      });

      await tx.team.updateMany({
        where: { organizationId: access.organizationId, managerId: userId },
        data: { managerId: null },
      });

      await tx.organizationUser.delete({
        where: { organizationId_userId: { organizationId: access.organizationId, userId } },
      });
    });

    // Mesma regra da desativação: só remove aqui se já estiver desconectada;
    // conectada, espera o webhook/health-check pegar na próxima queda.
    await cleanupInstanceIfDisconnected(access.organizationId, userId);

    // Mesmo cuidado do PATCH: só limpa a inscrição de push (global por User)
    // se não sobrar nenhuma outra organização ativa pra essa pessoa.
    const remainingActive = await countActiveMemberships(userId);
    if (remainingActive === 0) {
      await prisma.pushSubscription.deleteMany({ where: { userId } });
    }

    const remainingMemberships = await countMemberships(userId);
    if (remainingMemberships === 0) {
      const user = await prisma.user.findUnique({ where: { id: userId }, select: { image: true } });
      const previousKey = user?.image?.startsWith("avatars/") ? user.image : null;
      if (previousKey) {
        await prisma.user.update({ where: { id: userId }, data: { image: null } });
        await deleteAvatar(previousKey).catch(() => {});
      }
    }

    await logAudit({
      organizationId: access.organizationId,
      actorUserId: access.userId,
      actorName: access.session.user.name ?? access.session.user.email ?? "?",
      action: "MEMBER_REMOVED",
      targetType: "User",
      targetId: userId,
      detail: membership.user.name,
      ip: getClientIp(req),
    });

    return NextResponse.json({ ok: true });
  });
}
