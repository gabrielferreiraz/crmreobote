/**
 * Gravação dos horários marcados (CampaignRecipient.plannedAt). Cada função abre
 * a própria transação com o tenant; quem chama já conferiu a permissão.
 */
import { prismaRaw } from "@/lib/prisma";
import { setTenantOnTx } from "@/lib/tenant-context";
import type { Prisma } from "@/app/generated/prisma/client";
import { brazilStartOfDay } from "@/lib/timezone";
import { warmupDailyCap } from "@/lib/whatsapp/warmup";
import { CAMPAIGN_QUEUE_ORDER_BY } from "@/lib/campaigns/queue-order";
import { buildAutoPlan, buildFitPlan, buildPlan, type PlanBase } from "@/lib/campaigns/plan";

const TX_OPTIONS = { timeout: 60_000, maxWait: 10_000 } as const;

async function loadPlanBase(tx: Prisma.TransactionClient, campaignId: string, now: Date) {
  const campaign = await tx.campaign.findFirst({
    where: { id: campaignId },
    include: { instance: { select: { provider: true, firstConnectedAt: true } } },
  });
  if (!campaign) return null;
  const [sentToday, lastSent, lastFollowUp, pending] = await Promise.all([
    tx.campaignRecipient.count({ where: { campaignId, status: "SENT", sentAt: { gte: brazilStartOfDay(now) } } }),
    tx.campaignRecipient.aggregate({ where: { campaignId, status: "SENT" }, _max: { sentAt: true } }),
    tx.campaignRecipient.aggregate({ where: { campaignId, followUpSentAt: { not: null } }, _max: { followUpSentAt: true } }),
    tx.campaignRecipient.findMany({
      where: { campaignId, status: "PENDING" },
      orderBy: CAMPAIGN_QUEUE_ORDER_BY,
      select: { id: true, plannedAt: true },
    }),
  ]);
  const events = [lastSent._max.sentAt, lastFollowUp._max.followUpSentAt].filter((d): d is Date => !!d);
  const warmup = campaign.instance.provider === "EVOLUTION" ? warmupDailyCap(campaign.instance.firstConnectedAt) : null;
  const caps = [campaign.dailyCap, warmup].filter((c): c is number => c !== null);
  const base: PlanBase = {
    now,
    count: pending.length,
    schedule: campaign,
    minSec: campaign.delayMinSec,
    maxSec: campaign.delayMaxSec,
    dailyLimit: caps.length ? Math.min(...caps) : null,
    sentToday,
    lastEventAt: events.length ? new Date(Math.max(...events.map((d) => d.getTime()))) : null,
  };
  return { base, pending, auto: campaign.autoInterval };
}

export async function writePlan(tx: Prisma.TransactionClient, campaignId: string, ids: string[], times: Date[]) {
  for (let i = 0; i < ids.length; i += 5000) {
    const chunkIds = ids.slice(i, i + 5000);
    const chunkTimes = chunkIds.map((_, j) => times[i + j]?.toISOString() ?? null);
    await tx.$executeRaw`
      UPDATE "CampaignRecipient" AS r
      SET "plannedAt" = (v.at::timestamptz AT TIME ZONE 'UTC')
      FROM unnest(${chunkIds}::text[], ${chunkTimes}::text[]) AS v(id, at)
      WHERE r.id = v.id AND r."campaignId" = ${campaignId} AND r.status = 'PENDING'`;
  }
}

/**
 * Marca os horários de uma campanha que está começando. Falha não impede o
 * disparo: sem horário marcado, o motor segue o intervalo como sempre.
 */
export async function planCampaign(organizationId: string, campaignId: string): Promise<void> {
  try {
    await prismaRaw.$transaction(async (tx) => {
      await setTenantOnTx(tx, organizationId);
      const loaded = await loadPlanBase(tx, campaignId, new Date());
      if (!loaded || loaded.pending.length === 0) return;
      const times = loaded.auto ? buildAutoPlan(loaded.base).times : buildPlan(loaded.base);
      await writePlan(tx, campaignId, loaded.pending.map((p) => p.id), times);
    }, TX_OPTIONS);
  } catch (err) {
    console.error(`[campaigns] falha ao marcar os horários da campanha ${campaignId}`, err);
  }
}

export type ReplanSummary = {
  /** A campanha já tinha horários marcados antes deste pedido. */
  planned: boolean;
  pending: number;
  /** Quantos cabem no dia recalculado. */
  fitted: number;
  firstAt: string | null;
  /** Último envio do dia recalculado. */
  lastAt: string | null;
  averageMinutes: number | null;
};

/** Recalcula até o fim da janela. `apply: false` só mostra o que mudaria. */
export async function replanCampaign(organizationId: string, campaignId: string, apply: boolean): Promise<ReplanSummary | null> {
  return prismaRaw.$transaction(async (tx) => {
    await setTenantOnTx(tx, organizationId);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${campaignId}, 20260926))`;
    const loaded = await loadPlanBase(tx, campaignId, new Date());
    if (!loaded) return null;
    const { times, fitted } = loaded.auto ? buildAutoPlan(loaded.base) : buildFitPlan(loaded.base);
    if (apply && times.length > 0) await writePlan(tx, campaignId, loaded.pending.map((p) => p.id), times);
    return {
      planned: loaded.pending.some((p) => p.plannedAt !== null),
      pending: loaded.pending.length,
      fitted,
      firstAt: times[0]?.toISOString() ?? null,
      lastAt: fitted > 0 ? times[fitted - 1].toISOString() : null,
      averageMinutes: fitted > 1 ? Math.round((times[fitted - 1].getTime() - times[0].getTime()) / (fitted - 1) / 60_000) : null,
    };
  }, TX_OPTIONS);
}

/**
 * Depois de reordenar a fila: os horários ficam nas POSIÇÕES, só troca quem
 * ocupa cada um.
 */
export async function resequencePlan(tx: Prisma.TransactionClient, campaignId: string): Promise<void> {
  await tx.$executeRaw`
    WITH pending AS (
      SELECT id, "plannedAt", "queuePosition", "createdAt"
      FROM "CampaignRecipient"
      WHERE "campaignId" = ${campaignId} AND status = 'PENDING'
    ),
    line AS (SELECT id, row_number() OVER (ORDER BY "queuePosition" ASC NULLS LAST, "createdAt", id) AS n FROM pending),
    marks AS (SELECT "plannedAt", row_number() OVER (ORDER BY "plannedAt" ASC NULLS LAST) AS n FROM pending)
    UPDATE "CampaignRecipient" AS r
    SET "plannedAt" = marks."plannedAt"
    FROM line JOIN marks USING (n)
    WHERE r.id = line.id AND r."plannedAt" IS DISTINCT FROM marks."plannedAt"`;
}
