/**
 * Cupons de participação dos consultores.
 *
 * Regra (pedido da diretoria, 12/2026): a cada R$ 100.000 em vendas, 1 cupom.
 * Ao chegar em R$ 1.000.000 são 10 cupons; daí em diante cada novo bloco COMPLETO
 * de R$ 100.000 vale 2. O que não completa um bloco não gera cupom, mas continua
 * somado para o próximo.
 *
 * O resultado fica na tabela ConsultantCoupon (uma linha por consultor/organização),
 * que é a ÚNICA fonte lida pelo Ranking, pelo relatório "Cupons" e pelo Início.
 * Ela é derivada das vendas GANHAS (as mesmas do Ranking, via wonValueByPerson, que
 * já divide negócio compartilhado entre os responsáveis e conta cada venda uma vez):
 *  - quem grava são só syncConsultantCoupons / syncOrganizationCoupons (abaixo);
 *  - eles são disparados quando uma venda ou a divisão dela muda (lib/prisma.ts +
 *    lib/coupon-triggers.ts) — ganhar, reverter, perder, apagar, mudar valor,
 *    transferir de consultor ou dividir. Abrir uma página NUNCA grava;
 *  - rotina geral: POST /api/coupons/sync e scripts/sync-coupons.ts.
 */
import { prisma, prismaRaw } from "@/lib/prisma";
import { wonValueByPerson } from "@/lib/deals/split";
import { brazilDateStringToUTC } from "@/lib/timezone";
import { requireRole } from "@/lib/require-role";
import { requireSession } from "@/lib/require-session";
import { runWithTenant, setTenantOnTx } from "@/lib/tenant-context";
import type { Prisma } from "@/app/generated/prisma/client";

/** Valor de cada bloco que gera cupom. */
export const COUPON_BLOCK_VALUE = 100_000;
/** Blocos que valem 1 cupom cada (até R$ 1.000.000). */
const BASE_BLOCKS = 10;
/** Cupons por bloco depois dos BASE_BLOCKS. */
const COUPONS_PER_EXTRA_BLOCK = 2;

/**
 * Primeiro dia (calendário de Brasília) em que uma venda conta para os cupons.
 * Vendas ganhas antes disso não entram. Troque aqui para começar uma nova edição
 * e rode a sincronização geral.
 */
export const COUPON_START_DATE = "2026-12-01";

/** A fórmula, num lugar só. Total vendido (em reais) → quantidade de cupons. */
export function calculateCoupons(totalSales: number): number {
  if (!Number.isFinite(totalSales) || totalSales <= 0) return 0;
  // Em centavos inteiros: evita um erro de ponto flutuante derrubar um bloco.
  const blocks = Math.floor(Math.round(totalSales * 100) / (COUPON_BLOCK_VALUE * 100));
  return blocks <= BASE_BLOCKS ? blocks : BASE_BLOCKS + (blocks - BASE_BLOCKS) * COUPONS_PER_EXTRA_BLOCK;
}

// ─── Escrita (sincronização) ────────────────────────────────────────────────

/**
 * Recalcula e grava os cupons de `userIds` (ou, sem lista, de todos os membros ativos
 * mais quem já tem linha). Tudo numa transação com um lock por organização
 * (pg_advisory_xact_lock): duas sincronizações simultâneas se enfileiram, e cada uma
 * lê as vendas DEPOIS de ter o lock — a última a rodar sempre grava o dado mais novo.
 * Só mexe em linha que realmente mudou.
 */
async function recomputeCoupons(organizationId: string, userIds?: string[]) {
  return prismaRaw.$transaction(
    async (tx) => {
      await setTenantOnTx(tx, organizationId);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`consultant-coupons:${organizationId}`}, 0))`;
      return recomputeCouponsInTx(tx, organizationId, userIds);
    },
    { maxWait: 15_000, timeout: 60_000 },
  );
}

/** Miolo do recálculo, já dentro de uma transação com o tenant e o lock (exportado só para teste). */
export async function recomputeCouponsInTx(
  tx: Prisma.TransactionClient,
  organizationId: string,
  userIds?: string[],
): Promise<{ checked: number; changed: number }> {
  const existing = await tx.consultantCoupon.findMany({
    where: { organizationId },
    select: { userId: true, totalSales: true, coupons: true },
  });
  const existingByUser = new Map(existing.map((row) => [row.userId, row]));

  let ids = userIds;
  if (!ids) {
    const members = await tx.organizationUser.findMany({ where: { organizationId, active: true }, select: { userId: true } });
    ids = [...new Set([...members.map((m) => m.userId), ...existing.map((row) => row.userId)])];
  }
  ids = [...new Set(ids)];
  if (ids.length === 0) return { checked: 0, changed: 0 };

  const totals = await wonValueByPerson({
    organizationId,
    where: { closedAt: { gte: brazilDateStringToUTC(COUPON_START_DATE) } },
    personIds: ids,
    db: tx,
  });

  let changed = 0;
  for (const userId of ids) {
    const totalSales = Math.round((totals.get(userId) ?? 0) * 100) / 100;
    const coupons = calculateCoupons(totalSales);
    const current = existingByUser.get(userId);
    if (current && Number(current.totalSales) === totalSales && current.coupons === coupons) continue;
    await tx.consultantCoupon.upsert({
      where: { organizationId_userId: { organizationId, userId } },
      create: { organizationId, userId, totalSales, coupons },
      update: { totalSales, coupons },
    });
    changed += 1;
  }
  return { checked: ids.length, changed };
}

/** Recalcula os cupons de UM consultor a partir das vendas ganhas dele (inclui a parte dele em negócio dividido). */
export async function syncConsultantCoupons(consultantId: string, organizationId: string) {
  return recomputeCoupons(organizationId, [consultantId]);
}

/** Rotina geral: recalcula todos os consultores da organização (e zera quem perdeu vendas). */
export async function syncOrganizationCoupons(organizationId: string) {
  return recomputeCoupons(organizationId);
}

const pendingSyncs = new Map<string, ReturnType<typeof setTimeout>>();
const SYNC_DEBOUNCE_MS = 2_000;

/**
 * Agenda a sincronização da organização para daqui a pouco. Várias vendas mexidas em
 * sequência (ação em massa, importação) viram UMA sincronização. Nunca lança: uma falha
 * aqui não pode derrubar a gravação da venda que a disparou — a rotina geral conserta.
 */
export function scheduleCouponSync(organizationId: string) {
  if (pendingSyncs.has(organizationId)) return;
  const timer = setTimeout(() => {
    pendingSyncs.delete(organizationId);
    syncOrganizationCoupons(organizationId).catch((error) => console.error("[coupons] sync failed", error));
  }, SYNC_DEBOUNCE_MS);
  timer.unref?.();
  pendingSyncs.set(organizationId, timer);
}

// ─── Leitura (sempre da tabela) ─────────────────────────────────────────────

/** Cupons por pessoa. Precisa rodar DENTRO de runWithTenant. Quem não tem linha ainda volta 0. */
export async function getCouponsByUser(organizationId: string, userIds: string[]): Promise<Map<string, number>> {
  if (userIds.length === 0) return new Map();
  const rows = await prisma.consultantCoupon.findMany({
    where: { organizationId, userId: { in: userIds } },
    select: { userId: true, coupons: true },
  });
  return new Map(rows.map((row) => [row.userId, row.coupons]));
}

/**
 * Cupons do usuário LOGADO — e só dele: o id vem da sessão, não de parâmetro nenhum, então
 * não há como pedir os de outra pessoa por aqui.
 */
export async function getMyCoupons(): Promise<{ coupons: number; totalSales: number } | null> {
  const { organizationId, userId } = await requireSession();
  if (!organizationId || !userId) return null;
  return runWithTenant(organizationId, async () => {
    const row = await prisma.consultantCoupon.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { coupons: true, totalSales: true },
    });
    return { coupons: row?.coupons ?? 0, totalSales: Number(row?.totalSales ?? 0) };
  });
}

export type CouponReportRow = { userId: string; name: string; volume: number; coupons: number };
export type CouponReport = {
  rows: CouponReportRow[];
  totalCoupons: number;
  totalVolume: number;
  startDate: string;
};

/**
 * Relatório "Cupons": todos os consultores ativos, de quem tem mais cupons para quem tem
 * menos. A permissão é conferida AQUI (Dono e Gerente, a partir do banco), não só na tela:
 * sem esse papel volta null e nenhuma consulta de cupons roda.
 */
export async function getCouponReport(): Promise<CouponReport | null> {
  const access = await requireRole(["OWNER", "MANAGER"]);
  if (!access.ok || !access.organizationId) return null;
  const organizationId = access.organizationId;

  return runWithTenant(organizationId, async () => {
    const members = await prisma.organizationUser.findMany({
      where: { organizationId, active: true },
      select: { userId: true, user: { select: { name: true } } },
    });
    const stored = await prisma.consultantCoupon.findMany({
      where: { organizationId, userId: { in: members.map((m) => m.userId) } },
      select: { userId: true, totalSales: true, coupons: true },
    });
    const byUser = new Map(stored.map((row) => [row.userId, row]));
    const rows = members
      .map((m) => {
        const row = byUser.get(m.userId);
        return { userId: m.userId, name: m.user.name ?? "—", volume: Number(row?.totalSales ?? 0), coupons: row?.coupons ?? 0 };
      })
      .sort((a, b) => b.coupons - a.coupons || b.volume - a.volume || a.name.localeCompare(b.name, "pt-BR"));
    return {
      rows,
      totalCoupons: rows.reduce((sum, r) => sum + r.coupons, 0),
      totalVolume: rows.reduce((sum, r) => sum + r.volume, 0),
      startDate: COUPON_START_DATE,
    };
  });
}
