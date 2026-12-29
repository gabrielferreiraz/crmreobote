import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/require-role";
import { dealScopeWhere } from "@/lib/deals/split";
import { getSharedScope } from "@/lib/share-groups";
import { runWithTenant } from "@/lib/tenant-context";
import { planCampaign } from "@/lib/campaigns/plan-db";
import { normalizePhoneNumber } from "@/lib/phone-normalize";
import { resolvePreferredInstancesByOwner } from "@/lib/whatsapp/send";
import { validateRmktAndDelay, type RmktWaveInput } from "@/lib/campaigns/validate-rmkt";
import type { Prisma } from "@/app/generated/prisma/client";
import { readJsonObjectOrError } from "@/lib/read-body";

export const dynamic = "force-dynamic";

// Mais rápido que bulk-send-leads (80–1220s) de propósito — aqui o
// destinatário já é negócio ativo, relação já estabelecida.
const DEFAULT_DELAY_MIN_SEC = 50;
const DEFAULT_DELAY_MAX_SEC = 120;
const MAX_DEALS_PER_SEND = 2000;

// Liberado pra todos os papéis, inclusive Membro (consultor) — a seleção é
// sempre revalidada contra getDealScope/scopeWhere do papel de quem chama
// logo abaixo, então um Consultor só consegue mandar mensagem pros negócios
// que já são dele, mesmo mandando o id de negócio de outra pessoa na mão.
const ALLOWED_ROLES = ["OWNER", "MANAGER", "SUPERVISOR", "MEMBER"] as const;

export async function POST(req: Request) {
  const body = await readJsonObjectOrError(req);
  if (body instanceof NextResponse) return body;
  const { dealIds, scriptIds, rmktEnabled, rmktWaves, noReplyDays, markLostOnNoReply, delayMinSec, delayMaxSec, dailyCap, allowedWeekdays, windowStartHour, windowEndHour } =
    body as {
      dealIds?: string[];
      scriptIds?: string[];
      rmktEnabled?: boolean;
      rmktWaves?: RmktWaveInput[];
      noReplyDays?: number;
      /** Só tem efeito de verdade quando `waves.length > 0`, mesma condição
       * que já vale pro noReplyDays. O motivo é sempre "Não respondeu" e é
       * resolvido no servidor. */
      markLostOnNoReply?: boolean;
      delayMinSec?: number;
      delayMaxSec?: number;
      dailyCap?: number | null;
      allowedWeekdays?: number[];
      windowStartHour?: number;
      windowEndHour?: number;
    };

  const access = await requireRole([...ALLOWED_ROLES]);
  if (!access.ok) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });
  const { organizationId, userId, role } = access;

  if (!Array.isArray(dealIds) || dealIds.length === 0) {
    return NextResponse.json({ error: "Selecione ao menos um negócio" }, { status: 400 });
  }
  if (dealIds.length > MAX_DEALS_PER_SEND) {
    return NextResponse.json(
      { error: `Máximo de ${MAX_DEALS_PER_SEND} negócios por envio — selecione menos de uma vez` },
      { status: 400 },
    );
  }
  const uniqueScriptIds = Array.from(new Set(scriptIds ?? []));
  if (uniqueScriptIds.length === 0) return NextResponse.json({ error: "Selecione ao menos um script" }, { status: 400 });

  const validated = validateRmktAndDelay({
    rmktEnabled,
    rmktWaves,
    noReplyDays,
    delayMinSec,
    delayMaxSec,
    dailyCap,
    allowedWeekdays,
    windowStartHour,
    windowEndHour,
    defaultDelayMinSec: DEFAULT_DELAY_MIN_SEC,
    defaultDelayMaxSec: DEFAULT_DELAY_MAX_SEC,
  });
  if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400 });
  const {
    resolvedNoReplyDays,
    waves,
    resolvedDelayMinSec,
    resolvedDelayMaxSec,
    resolvedDailyCap,
    resolvedAllowedWeekdays,
    resolvedWindowStartHour,
    resolvedWindowEndHour,
  } = validated;

  return runWithTenant(organizationId, async () => {
    // Privado por consultor: um script só pode ser usado por quem o criou —
    // reforça no backend o que o picker já filtra (ver GET
    // /api/message-scripts?mine=true), nunca confia só na UI. Junta os
    // scripts "iniciais" com os de cada onda de RMKT (mesmo padrão de
    // bulk-send-leads) — os dois precisam da mesma validação de dono.
    const allScriptIds = Array.from(new Set([...uniqueScriptIds, ...waves.map((w) => w.scriptId)]));
    const scriptRows = await prisma.messageScript.findMany({
      where: { id: { in: allScriptIds }, organizationId, createdById: userId },
      select: { id: true, steps: true, version: true },
    });
    const stepsByScriptId = new Map(scriptRows.map((s) => [s.id, s.steps]));
    // Versão do script no momento da cópia (ver lib/campaigns/script-sync.ts).
    const versionByScriptId = new Map(scriptRows.map((s) => [s.id, s.version]));
    for (const id of uniqueScriptIds) {
      if (!stepsByScriptId.has(id)) return NextResponse.json({ error: "Um dos scripts selecionados é inválido" }, { status: 400 });
    }
    for (const wave of waves) {
      if (!stepsByScriptId.has(wave.scriptId)) {
        return NextResponse.json({ error: "Script de uma das ondas de RMKT é inválido" }, { status: 400 });
      }
    }

    // markLostOnNoReply só faz sentido de verdade quando o "não respondeu"
    // em si vai rodar (waves.length > 0, mesma condição de noReplyDays
    // logo abaixo) — sem onda configurada, ninguém nunca expira, então o
    // motivo nunca seria usado.
    const resolvedMarkLostOnNoReply = waves.length > 0 && !!markLostOnNoReply;
    let resolvedNoReplyLossReasonId: string | undefined;
    if (resolvedMarkLostOnNoReply) {
      let reason = await prisma.lossReason.findFirst({
        where: { organizationId, label: "Não respondeu" },
        select: { id: true },
      });
      if (!reason) {
        const maxOrder = await prisma.lossReason.aggregate({
          where: { organizationId },
          _max: { order: true },
        });
        reason = await prisma.lossReason.create({
          data: { organizationId, label: "Não respondeu", order: (maxOrder._max.order ?? -1) + 1 },
          select: { id: true },
        });
      }
      resolvedNoReplyLossReasonId = reason.id;
    }

    // Nunca confia na seleção vinda do cliente — revalida contra o escopo
    // de negócios que este usuário de fato enxerga (mesmo padrão de toda
    // rota de negócio, ver lib/team-scope.ts).
    const scope = await getSharedScope(organizationId, userId, role, "shareDeals");
    const deals = await prisma.deal.findMany({
      where: { id: { in: dealIds }, organizationId, ...dealScopeWhere(scope) },
      include: { contact: true, owner: { select: { id: true, name: true } } },
    });

    if (deals.length === 0) {
      return NextResponse.json({ error: "Nenhum negócio válido nessa seleção" }, { status: 400 });
    }

    // Um dono pode ter 2 instâncias CONECTADAS ao mesmo tempo (Evolution +
    // Meta — ver WhatsAppInstance.provider); resolve sempre preferindo a
    // Meta, mesmo critério de resolveConnectedInstance (ver
    // resolvePreferredInstancesByOwner). Antes disso, um `Map` construído
    // direto da lista pegava qualquer uma das duas (ordem do Postgres, não
    // determinística) em vez de sempre a mesma.
    const ownerIds = Array.from(new Set(deals.map((d) => d.owner.id)));
    const instanceByOwnerId = await resolvePreferredInstancesByOwner(organizationId, ownerIds);

    type PendingRecipient = { contactId: string; dealId: string; instanceId: string };
    const pending: PendingRecipient[] = [];
    let skippedNoPhone = 0;
    let skippedNoInstance = 0;

    for (const deal of deals) {
      const phoneNormalized = normalizePhoneNumber(deal.contact.whatsapp || deal.contact.phone);
      if (!phoneNormalized) {
        skippedNoPhone += 1;
        continue;
      }
      const instance = instanceByOwnerId.get(deal.owner.id);
      if (!instance) {
        skippedNoInstance += 1;
        continue;
      }
      pending.push({ contactId: deal.contactId, dealId: deal.id, instanceId: instance.id });
    }

    if (pending.length === 0) {
      return NextResponse.json({
        campaignId: null,
        queued: 0,
        skippedNoPhone,
        skippedNoInstance,
        skippedDuplicateContact: 0,
      });
    }

    // Um mesmo contato pode aparecer em 2 negócios selecionados — só a
    // primeira ocorrência vira destinatário (CampaignRecipient é único por
    // contato dentro da campanha), as demais contam como duplicata.
    const seenContactIds = new Set<string>();
    const recipientsData: { contactId: string; dealId: string; instanceId: string }[] = [];
    let skippedDuplicateContact = 0;
    for (const p of pending) {
      if (seenContactIds.has(p.contactId)) {
        skippedDuplicateContact += 1;
        continue;
      }
      seenContactIds.add(p.contactId);
      recipientsData.push(p);
    }

    const now = new Date();
    const campaign = await prisma.campaign.create({
      data: {
        organizationId,
        name: `Envio em massa · ${access.session.user.name ?? "Consultor"} · ${now.toLocaleDateString("pt-BR")} ${now.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`,
        status: "RUNNING",
        source: "PIPELINE_BULK",
        // Mais de um script selecionado = sorteio com peso igual entre eles
        // a cada destinatário (ver pickWeighted em lib/campaigns/spintax.ts)
        // — mesmo mecanismo de A/B já usado em campanhas MANUAL, só que
        // exposto aqui pela 1ª vez na UI de envio em massa do Pipeline.
        messageTemplates: uniqueScriptIds.map((id) => ({
          steps: stepsByScriptId.get(id),
          weight: 1,
          scriptId: id,
          scriptVersion: versionByScriptId.get(id),
        })) as unknown as Prisma.InputJsonValue,
        audienceFilter: { jobTitles: [], tags: [], cities: [] } as unknown as Prisma.InputJsonValue,
        // Obrigatório no schema, mas não usado de fato pra PIPELINE_BULK —
        // cada destinatário carrega a própria instanceId (ver acima).
        instanceId: recipientsData[0].instanceId,
        delayMinSec: resolvedDelayMinSec,
        delayMaxSec: resolvedDelayMaxSec,
        autoInterval: (body as { autoInterval?: unknown }).autoInterval === true,
        dailyCap: resolvedDailyCap,
        allowedWeekdays: resolvedAllowedWeekdays,
        windowStartHour: resolvedWindowStartHour,
        windowEndHour: resolvedWindowEndHour,
        // RMKT — pedido explícito de paridade com quem ainda não tem
        // negócio (ver lib/campaigns/engine.ts, que agora processa onda de
        // RMKT pra qualquer campanha com noReplyDays preenchido, não só
        // LEAD_CAPTURE). noReplyDays só entra de verdade se `waves.length`
        // > 0 — sem onda configurada, não faz sentido "expirar" ninguém.
        rmktWaves:
          waves.length > 0
            ? (waves.map((w) => ({
                dayOffset: w.dayOffset,
                templates: [{ steps: stepsByScriptId.get(w.scriptId), weight: 1, scriptId: w.scriptId, scriptVersion: versionByScriptId.get(w.scriptId) }],
              })) as unknown as Prisma.InputJsonValue)
            : undefined,
        noReplyDays: waves.length > 0 ? resolvedNoReplyDays : undefined,
        markLostOnNoReply: resolvedMarkLostOnNoReply,
        noReplyLossReasonId: resolvedNoReplyLossReasonId,
        createdById: userId,
      },
    });

    await prisma.campaignRecipient.createMany({
      data: recipientsData.map((r) => ({
        campaignId: campaign.id,
        contactId: r.contactId,
        dealId: r.dealId,
        instanceId: r.instanceId,
      })),
      skipDuplicates: true,
    });
    await planCampaign(organizationId, campaign.id);

    return NextResponse.json({
      campaignId: campaign.id,
      queued: recipientsData.length,
      skippedNoPhone,
      skippedNoInstance,
      skippedDuplicateContact,
    });
  });
}
