import type { ExpectationFunnel } from "@/lib/goals/funnel-calc";

/**
 * Tipos e soma do Funil de Expectativa que a TELA também usa (team-manager,
 * consultant-funnel-display, team-funnel-summary). Ficam aqui, longe de
 * lib/goals/consultant-funnel.ts, porque aquele arquivo importa o Prisma —
 * um componente "use client" que importasse dele arrastaria o `pg` para o
 * pacote do navegador e quebraria o build ("Can't resolve 'dns'/'net'/'tls'").
 * Nada de import de servidor neste arquivo.
 */

export type RealFunnelCounts = {
  sales: number;
  hotDeals: number;
  visits: number;
  calls: number;
};

export type ConsultantFunnelEntry = {
  consultant: { id: string; name: string };
  goal: { targetValue: number; averageTicket: number } | null;
  expectation: ExpectationFunnel | null;
  real: RealFunnelCounts;
  /** Dias úteis EFETIVOS do mês (já considerando o ajuste manual, se houver) — a tela usa isso pra alternar "por mês"/"por dia útil" em QUALQUER etapa (ver ConsultantFunnelDisplay), não só ligações. */
  businessDays: number;
  /** O calendário puro (segunda a sexta), sem ajuste nenhum — a tela mostra isso como "o padrão seria X" e usa como valor inicial do campo editável quando ainda não há ajuste salvo. */
  calendarBusinessDays: number;
  /** null = sem ajuste manual (usa o calendário). Só vem preenchido quando alguém digitou um valor diferente (férias). */
  businessDaysOverride: number | null;
  /** Ticket médio histórico (todas as vendas ganhas, sem filtro de mês) — sugestão pra tela, nunca usada no cálculo sozinha. null = sem venda com valor ainda. */
  overallAverageTicket: number | null;
};

export type FunnelTotals = {
  calls: number;
  visits: number;
  hotDeals: number;
  sales: number;
};

export type FunnelAggregate = {
  totalTargetValue: number;
  consultantsWithGoal: number;
  totalConsultants: number;
  callsPerDayTotal: number;
  expectation: FunnelTotals;
  real: FunnelTotals;
};

/**
 * Soma TODOS os consultores (e líderes) de uma lista de `ConsultantFunnelEntry`
 * já no escopo de quem pede — usada tanto por Equipes (edição) quanto por
 * Relatórios (só leitura), pra nunca ter duas contas divergentes do mesmo
 * "total de todas as equipes juntas". Só entra na soma quem TEM meta+expectativa
 * definida pra este mês (`totalConsultants` continua contando todo mundo, com ou sem meta).
 */
export function aggregateFunnelEntries(entries: ConsultantFunnelEntry[]): FunnelAggregate {
  const withGoal = entries.filter((e) => e.goal && e.expectation);
  const sum = (pick: (e: ConsultantFunnelEntry) => number) => withGoal.reduce((total, e) => total + pick(e), 0);
  return {
    totalTargetValue: sum((e) => e.goal!.targetValue),
    consultantsWithGoal: withGoal.length,
    totalConsultants: entries.length,
    callsPerDayTotal: sum((e) => e.expectation!.callsPerDay),
    expectation: {
      calls: sum((e) => e.expectation!.calls),
      visits: sum((e) => e.expectation!.visits),
      hotDeals: sum((e) => e.expectation!.hotDeals),
      sales: sum((e) => e.expectation!.sales),
    },
    real: {
      calls: sum((e) => e.real.calls),
      visits: sum((e) => e.real.visits),
      hotDeals: sum((e) => e.real.hotDeals),
      sales: sum((e) => e.real.sales),
    },
  };
}
