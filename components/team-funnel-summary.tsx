import { BarChart3 } from "lucide-react";
import { ExpectationFunnel } from "@/components/charts/expectation-funnel";
import { formatCurrency } from "@/lib/format";

export type FunnelTotals = {
  calls: number;
  visits: number;
  hotDeals: number;
  sales: number;
};

/**
 * Visão agregada — soma de TODOS os consultores (e líderes) no escopo de
 * quem olha, não um consultor só. Só pra Dono/Gerente (ver `showAggregate`
 * em team-manager.tsx) — pedido explícito: "ver o total de todas as
 * equipes juntas, uma visão diferente". Mesmo visual de
 * ConsultantFunnelDisplay (triângulo fixo + cor por desempenho), mas sem o
 * alternador mês/dia (não faz sentido somar "por dia" de gente com mês
 * ainda incompleto de forma útil aqui) e sem editar nada — é só leitura.
 */
export function TeamFunnelSummary({
  totalTargetValue,
  consultantsWithGoal,
  totalConsultants,
  callsPerDayTotal,
  expectation,
  real,
}: {
  totalTargetValue: number;
  consultantsWithGoal: number;
  totalConsultants: number;
  callsPerDayTotal: number;
  expectation: FunnelTotals;
  real: FunnelTotals;
}) {
  function ratio(target: number, actual: number): number {
    return target > 0 ? Math.min(1, actual / target) : 1;
  }

  const expectationStages = [
    { id: "calls", label: "Ligações atendidas", count: expectation.calls, unit: "lig." },
    { id: "visits", label: "Visitas produtivas", count: expectation.visits, unit: "vis." },
    { id: "hotDeals", label: "Negócios quentes", count: expectation.hotDeals, unit: "neg." },
    { id: "sales", label: "Vendas", count: expectation.sales, unit: "venda(s)" },
  ];
  const realStages = [
    { id: "calls", label: "Ligações atendidas", count: real.calls, unit: "lig.", ratio: ratio(expectation.calls, real.calls) },
    { id: "visits", label: "Visitas produtivas", count: real.visits, unit: "vis.", ratio: ratio(expectation.visits, real.visits) },
    {
      id: "hotDeals",
      label: "Negócios quentes",
      count: real.hotDeals,
      unit: "neg.",
      ratio: ratio(expectation.hotDeals, real.hotDeals),
    },
    { id: "sales", label: "Vendas", count: real.sales, unit: "venda(s)", ratio: ratio(expectation.sales, real.sales) },
  ];

  return (
    <div className="card space-y-4 p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-neutral-100 dark:bg-neutral-800">
          <BarChart3 className="h-5 w-5 text-neutral-500 dark:text-neutral-400" strokeWidth={2} />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-medium tracking-wide text-neutral-400 uppercase dark:text-neutral-500">
            Visão geral
          </p>
          <h2 className="text-xl font-semibold text-neutral-900 dark:text-neutral-100">Todas as equipes juntas</h2>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-xs text-neutral-500 dark:text-neutral-400">
        <span>
          Meta somada do mês: <strong className="text-neutral-700 dark:text-neutral-300">{formatCurrency(totalTargetValue)}</strong>
        </span>
        <span>
          Ligações atendidas/dia útil (todo mundo): <strong className="text-neutral-700 dark:text-neutral-300">{callsPerDayTotal}</strong>
        </span>
        <span>
          {consultantsWithGoal} de {totalConsultants} consultor{totalConsultants === 1 ? "" : "es"} com meta definida este mês
        </span>
      </div>

      {consultantsWithGoal === 0 ? (
        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          Nenhum consultor com meta definida este mês ainda — defina a primeira abaixo, na equipe de cada um.
        </p>
      ) : (
        <div className="grid gap-6 sm:grid-cols-2">
          <div>
            <p className="mb-2 text-xs font-semibold tracking-wide text-neutral-400 uppercase dark:text-neutral-500">
              Expectativa (soma)
            </p>
            <ExpectationFunnel bands={expectationStages} color="#2a78d6" />
          </div>
          <div>
            <p className="mb-2 text-xs font-semibold tracking-wide text-neutral-400 uppercase dark:text-neutral-500">
              Real (soma, este mês)
            </p>
            <ExpectationFunnel bands={realStages} color="#10b981" />
          </div>
        </div>
      )}
    </div>
  );
}
