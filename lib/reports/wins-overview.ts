import { prisma } from "@/lib/prisma";
import type { DealScope } from "@/lib/team-scope";
import { dealScopeWhere } from "@/lib/deals/split";
import { computeDealShares, shareOfValue } from "@/lib/deals/split-shares";
import { resolveAvatarUrl } from "@/lib/r2";
import { brazilDateKey } from "@/lib/timezone";
import type { WinsBucket, WinsPerson } from "@/lib/reports/wins-view";

/**
 * Ganhos de TODAS as pessoas do escopo, somados por dia e funil — alimenta a
 * lista de consultores, os totais e o gráfico da tela "Negócios ganhos". Venda
 * dividida conta pra cada responsável com a parte dele (mesma regra do ranking).
 */
export async function getWinsOverview(organizationId: string, scope: DealScope): Promise<WinsPerson[]> {
  const [members, deals] = await Promise.all([
    prisma.organizationUser.findMany({
      where: { organizationId, ...(scope.type === "owners" ? { userId: { in: scope.ownerIds } } : {}) },
      select: {
        userId: true,
        active: true,
        area: true,
        team: { select: { name: true } },
        user: { select: { name: true, image: true } },
      },
    }),
    prisma.deal.findMany({
      where: { AND: [{ organizationId, status: "WON" }, dealScopeWhere(scope)] },
      select: {
        ownerId: true,
        value: true,
        grossValue: true,
        closedAt: true,
        pipelineId: true,
        participants: { select: { userId: true, sharePercent: true } },
      },
    }),
  ]);

  const byPerson = new Map<string, Map<string, WinsBucket>>(members.map((m) => [m.userId, new Map()]));
  for (const deal of deals) {
    const day = deal.closedAt ? brazilDateKey(deal.closedAt) : "";
    const value = deal.value ? Number(deal.value) : 0;
    const gross = deal.grossValue ? Number(deal.grossValue) : 0;
    const isSplit = deal.participants.length > 0;
    for (const share of computeDealShares(deal.ownerId, deal.participants)) {
      const buckets = byPerson.get(share.userId);
      if (!buckets) continue;
      const key = `${day}|${deal.pipelineId}`;
      const bucket = buckets.get(key) ?? { day, pipelineId: deal.pipelineId, count: 0, value: 0, gross: 0, splitCount: 0, splitValue: 0 };
      const part = shareOfValue(value, share.percent);
      bucket.count += 1;
      bucket.value += part;
      bucket.gross += shareOfValue(gross, share.percent);
      if (isSplit) {
        bucket.splitCount += 1;
        bucket.splitValue += part;
      }
      buckets.set(key, bucket);
    }
  }

  return Promise.all(
    members
      // Vendedores aparecem todos, ativos e inativos (a tela filtra). Quem não
      // vende (RH, Administrativo…) só aparece se tiver algum ganho.
      .filter((m) => byPerson.get(m.userId)!.size > 0 || m.area === "VENDAS")
      .map(async (m) => ({
        id: m.userId,
        name: m.user.name,
        photoUrl: await resolveAvatarUrl(m.user.image),
        active: m.active,
        team: m.team?.name ?? null,
        buckets: Array.from(byPerson.get(m.userId)!.values()),
      })),
  );
}
