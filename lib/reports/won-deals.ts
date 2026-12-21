import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { computeDealShares, dealPartOf, shareOfValue } from "@/lib/deals/split-shares";
import type { DealScope } from "@/lib/team-scope";
import { dealTagWhere } from "@/lib/reports/tags";

/**
 * "Quais negócios essa pessoa fechou" — a lista por trás do número do card
 * "Negócios fechados" do relatório (ver lib/reports/commercial-data.ts,
 * dealsClosedRanking). Usada pelo painel do ranking (GET
 * /api/reports/won-deals) e pela página completa de ganhos de uma pessoa
 * (app/(dashboard)/relatorios/ganhos).
 *
 * Mesma regra do ranking (status WON + closedAt no período + funil + tags, e
 * negócio dividido conta pra cada responsável só com a PARTE dele — ver
 * wonSplitAdjustments em lib/deals/split.ts), pra o total desta lista nunca
 * divergir do número que a pessoa clicou pra abrir.
 */
export type WonDealSplit = {
  /** Porcentagem da pessoa da lista. */
  percent: number;
  /** Venda inteira (todos os responsáveis juntos). */
  totalValue: number;
  totalGrossValue: number | null;
  /** Os OUTROS responsáveis, com a parte de cada um. */
  others: { name: string; percent: number; value: number }[];
};

export type WonDealRow = {
  id: string;
  name: string;
  contactId: string;
  contactName: string;
  /** Valor líquido que conta pra pessoa — só a parte dela quando dividido. */
  value: number;
  grossValue: number | null;
  /** null = negócio não dividido. */
  split: WonDealSplit | null;
  creditType: string | null;
  closedAt: string | null;
  pipelineId: string;
  pipelineName: string;
};

export type WonDealsResult = {
  items: WonDealRow[];
  total: number;
  sumValue: number;
  sumGrossValue: number;
  /** Quantos dos `total` são divididos e quanto a parte da pessoa neles soma. */
  splitCount: number;
  splitValue: number;
  firstClosedAt: string | null;
  lastClosedAt: string | null;
};

export function ownerInScope(scope: DealScope, ownerId: string): boolean {
  return scope.type === "all" || scope.ownerIds.includes(ownerId);
}

/** Teto da lista completa da tela "Negócios ganhos" (hoje quem mais vendeu tem ~250). */
export const ALL_WINS_LIMIT = 3000;

/** Negócios da pessoa: como responsável principal OU co-responsável. */
function wonByPersonWhere(userId: string): Prisma.DealWhereInput {
  return { OR: [{ ownerId: userId }, { participants: { some: { userId } } }] };
}

/**
 * Devolve null quando `ownerId` está fora do escopo de quem pediu — nunca
 * uma lista vazia, pra a rota conseguir responder 403/404 em vez de fingir
 * que a pessoa "não fechou nada" (e nunca vazar deal de quem o papel de
 * quem pede não enxerga: Gerente só vê o próprio time, Supervisor só a
 * equipe, Consultor só o próprio — mesma régua de getDealScope).
 */
export async function fetchWonDeals(params: {
  organizationId: string;
  scope: DealScope;
  ownerId: string;
  from?: Date | null;
  to?: Date | null;
  pipelineId?: string | null;
  /** Tags do filtro do relatório (já normalizadas) — o contato do negócio tem alguma delas. */
  tags?: string[];
  skip?: number;
  take: number;
}): Promise<WonDealsResult | null> {
  const { organizationId, scope, ownerId, from, to, pipelineId, tags = [], skip = 0, take } = params;
  if (!ownerInScope(scope, ownerId)) return null;

  const where: Prisma.DealWhereInput = {
    organizationId,
    status: "WON",
    ...wonByPersonWhere(ownerId),
    ...(pipelineId ? { pipelineId } : {}),
    ...dealTagWhere(tags),
    ...(from || to ? { closedAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
  };

  // Em paralelo — cada operação do Prisma custa várias idas-e-voltas ao
  // Postgres por causa da transação de RLS (ver withTenantRls em lib/prisma.ts).
  const [rows, agg, divided] = await Promise.all([
    prisma.deal.findMany({
      where,
      // Mais recente primeiro; id desempata pra "carregar mais" nunca repetir
      // nem pular linha quando vários negócios fecham no mesmo instante.
      orderBy: [{ closedAt: { sort: "desc", nulls: "last" } }, { id: "desc" }],
      skip,
      take,
      select: {
        id: true,
        name: true,
        value: true,
        grossValue: true,
        creditType: true,
        closedAt: true,
        ownerId: true,
        pipelineId: true,
        owner: { select: { name: true } },
        participants: {
          orderBy: { createdAt: "asc" },
          select: { userId: true, sharePercent: true, user: { select: { name: true } } },
        },
        contact: { select: { id: true, name: true } },
        pipeline: { select: { name: true } },
      },
    }),
    prisma.deal.aggregate({
      where,
      _count: true,
      _sum: { value: true, grossValue: true },
      _min: { closedAt: true },
      _max: { closedAt: true },
    }),
    // Só os divididos do período inteiro (não da página): a soma acima traz o
    // valor cheio deles, e aqui sai a diferença até a parte da pessoa.
    prisma.deal.findMany({
      where: { AND: [where, { participants: { some: {} } }] },
      select: {
        ownerId: true,
        value: true,
        grossValue: true,
        participants: { select: { userId: true, sharePercent: true } },
      },
    }),
  ]);

  let sumValue = agg._sum.value ? Number(agg._sum.value) : 0;
  let sumGrossValue = agg._sum.grossValue ? Number(agg._sum.grossValue) : 0;
  let splitValue = 0;
  for (const d of divided) {
    const value = d.value ? Number(d.value) : 0;
    const grossValue = d.grossValue ? Number(d.grossValue) : 0;
    const part = dealPartOf(ownerId, { ownerId: d.ownerId, value, grossValue, participants: d.participants });
    if (!part) continue;
    sumValue += part.value - value;
    sumGrossValue += (part.grossValue ?? 0) - grossValue;
    splitValue += part.value;
  }
  const cents = (n: number) => Math.round(n * 100) / 100;

  return {
    items: rows.map((d) => {
      const totalValue = d.value ? Number(d.value) : 0;
      const totalGrossValue = d.grossValue ? Number(d.grossValue) : null;
      const part = dealPartOf(ownerId, {
        ownerId: d.ownerId,
        value: totalValue,
        grossValue: totalGrossValue,
        participants: d.participants,
      });
      const nameById = new Map([[d.ownerId, d.owner.name], ...d.participants.map((p) => [p.userId, p.user.name] as const)]);
      return {
        id: d.id,
        name: d.name,
        contactId: d.contact.id,
        contactName: d.contact.name,
        value: part?.value ?? totalValue,
        grossValue: part ? part.grossValue : totalGrossValue,
        split:
          part && d.participants.length > 0
            ? {
                percent: part.percent,
                totalValue,
                totalGrossValue,
                others: computeDealShares(d.ownerId, d.participants)
                  .filter((s) => s.userId !== ownerId)
                  .map((s) => ({
                    name: nameById.get(s.userId) ?? "Outro responsável",
                    percent: s.percent,
                    value: shareOfValue(totalValue, s.percent),
                  })),
              }
            : null,
        creditType: d.creditType,
        closedAt: d.closedAt ? d.closedAt.toISOString() : null,
        pipelineId: d.pipelineId,
        pipelineName: d.pipeline.name,
      };
    }),
    total: agg._count,
    sumValue: cents(sumValue),
    sumGrossValue: cents(sumGrossValue),
    splitCount: divided.length,
    splitValue: cents(splitValue),
    firstClosedAt: agg._min.closedAt ? agg._min.closedAt.toISOString() : null,
    lastClosedAt: agg._max.closedAt ? agg._max.closedAt.toISOString() : null,
  };
}
