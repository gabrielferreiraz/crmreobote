"use client";

import { useState } from "react";
import { Phone } from "lucide-react";
import { ExpectationFunnel } from "@/components/charts/expectation-funnel";
import { formatCurrency } from "@/lib/format";
import type { ExpectationFunnel as ExpectationFunnelData } from "@/lib/goals/funnel-calc";
import type { RealFunnelCounts } from "@/lib/goals/consultant-funnel";

/**
 * Funil de Expectativa x Real, lado a lado — cada um é um triângulo de
 * cabeça pra baixo de verdade (ver components/charts/expectation-funnel.tsx),
 * não barra de gráfico, com dois conjuntos de números (meta calculada vs. o
 * que já aconteceu de verdade no mês). Ordem de cima pra baixo (maior pro
 * menor, como o funil de vendas de sempre): Ligações → Visitas → Negócios
 * quentes → Vendas.
 *
 * Alterna "por mês"/"por dia útil" nas DUAS colunas e em TODAS as etapas
 * (pedido explícito: "se tem tantas ligações por mês é tantos por dia e
 * assim no mesmo pros outros") — mesma regra de arredondamento pra cima de
 * lib/goals/funnel-calc.ts, não um cálculo à parte.
 */
export function ConsultantFunnelDisplay({
  goal,
  expectation,
  real,
  businessDays,
}: {
  goal: { targetValue: number; averageTicket: number } | null;
  expectation: ExpectationFunnelData | null;
  real: RealFunnelCounts;
  businessDays: number;
}) {
  const [perDay, setPerDay] = useState(false);

  if (!goal || !expectation) {
    return (
      <p className="text-sm text-neutral-500 dark:text-neutral-400">
        Nenhuma meta definida para este mês ainda.
      </p>
    );
  }

  // real ÷ esperado pra cada etapa, sem passar de 1 — é o que decide o
  // brilho da cor no funil Real (ver ExpectationFunnel): quanto mais longe
  // da meta DAQUELA etapa, mais escura a faixa fica. O funil de Expectativa
  // nunca leva `ratio` (ele É a meta, não tem "o quanto já bateu"). Sempre
  // calculado em cima do total do MÊS, nunca do valor por dia — a proporção
  // é a mesma dos dois jeitos, e assim não oscila por causa de arredondamento.
  function ratio(target: number, actual: number): number {
    return target > 0 ? Math.min(1, actual / target) : 1;
  }

  // "Por dia útil" é só uma LEITURA diferente do mesmo número — mas aqui,
  // diferente do card de ligações acima (que precisa ser inteiro pra virar
  // meta diária de verdade), mostra o número QUEBRADO por padrão: 10 vendas
  // em 22 dias úteis é "0,5 vendas/dia", não "1 venda/dia" (arredondar pra
  // cima sempre faria parecer o dobro da meta real). Só sobe pro inteiro de
  // cima quando já está bem perto dele (diferença ≤ 0,1) — pedido explícito
  // do usuário.
  const CLOSE_TO_NEXT_INTEGER = 0.1;
  function displayCount(monthly: number): number {
    if (!perDay) return monthly;
    const raw = monthly / businessDays;
    const ceiled = Math.ceil(raw);
    if (ceiled - raw <= CLOSE_TO_NEXT_INTEGER) return ceiled;
    return Math.round(raw * 10) / 10;
  }
  function displayUnit(base: string): string {
    return perDay ? `${base}/dia` : base;
  }

  const expectationStages = [
    { id: "calls", label: "Ligações atendidas", count: displayCount(expectation.calls), unit: displayUnit("lig.") },
    { id: "visits", label: "Visitas produtivas", count: displayCount(expectation.visits), unit: displayUnit("vis.") },
    { id: "hotDeals", label: "Negócios quentes", count: displayCount(expectation.hotDeals), unit: displayUnit("neg.") },
    { id: "sales", label: "Vendas", count: displayCount(expectation.sales), unit: displayUnit("venda(s)") },
  ];
  const realStages = [
    {
      id: "calls",
      label: "Ligações atendidas",
      count: displayCount(real.calls),
      unit: displayUnit("lig."),
      ratio: ratio(expectation.calls, real.calls),
    },
    {
      id: "visits",
      label: "Visitas produtivas",
      count: displayCount(real.visits),
      unit: displayUnit("vis."),
      ratio: ratio(expectation.visits, real.visits),
    },
    {
      id: "hotDeals",
      label: "Negócios quentes",
      count: displayCount(real.hotDeals),
      unit: displayUnit("neg."),
      ratio: ratio(expectation.hotDeals, real.hotDeals),
    },
    {
      id: "sales",
      label: "Vendas",
      count: displayCount(real.sales),
      unit: displayUnit("venda(s)"),
      ratio: ratio(expectation.sales, real.sales),
    },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-xs text-neutral-500 dark:text-neutral-400">
        <span>
          Meta do mês: <strong className="text-neutral-700 dark:text-neutral-300">{formatCurrency(goal.targetValue)}</strong>
        </span>
        <span>
          Ticket médio: <strong className="text-neutral-700 dark:text-neutral-300">{formatCurrency(goal.averageTicket)}</strong>
        </span>
      </div>

      {/* Destacado à parte — é a ÚNICA das 5 metas que vira ação do dia a dia
          do consultor (as outras são totais do mês inteiro); antes estava
          perdido junto de "Meta do mês"/"Ticket médio", no mesmo peso visual
          de dado de contexto. */}
      <div className="flex items-center gap-3 rounded-lg border border-brand/20 bg-brand/5 px-4 py-3 dark:border-brand/30 dark:bg-brand/10">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand/15 dark:bg-brand/20">
          <Phone className="h-5 w-5 text-brand" strokeWidth={2} />
        </div>
        <div className="min-w-0">
          <p className="text-2xl leading-none font-bold tabular-nums text-neutral-900 dark:text-neutral-100">
            {expectation.callsPerDay}
            <span className="ml-1.5 block text-sm leading-snug font-medium text-neutral-500 sm:inline dark:text-neutral-400">
              ligações atendidas / dia útil
            </span>
          </p>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
            A meta diária pra bater {expectation.calls} ligações atendidas no mês inteiro.
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">
          {perDay ? `Mostrando por dia útil (${businessDays} no mês)` : "Mostrando o total do mês"}
        </p>
        <div className="flex rounded-md border border-neutral-200 bg-neutral-100 p-0.5 dark:border-neutral-800 dark:bg-neutral-800 sm:inline-flex">
          <button
            type="button"
            onClick={() => setPerDay(false)}
            className={`flex-1 rounded px-2.5 py-1.5 text-xs font-medium transition-colors sm:flex-initial sm:py-1 ${
              !perDay
                ? "bg-white text-neutral-900 shadow-sm dark:bg-neutral-900 dark:text-neutral-100"
                : "text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200"
            }`}
          >
            Por mês
          </button>
          <button
            type="button"
            onClick={() => setPerDay(true)}
            className={`flex-1 rounded px-2.5 py-1.5 text-xs font-medium transition-colors sm:flex-initial sm:py-1 ${
              perDay
                ? "bg-white text-neutral-900 shadow-sm dark:bg-neutral-900 dark:text-neutral-100"
                : "text-neutral-500 hover:text-neutral-800 dark:text-neutral-400 dark:hover:text-neutral-200"
            }`}
          >
            Por dia útil
          </button>
        </div>
      </div>

      <div className="grid gap-6 sm:grid-cols-2">
        <div>
          <p className="mb-2 text-xs font-semibold tracking-wide text-neutral-400 uppercase dark:text-neutral-500">Expectativa</p>
          <ExpectationFunnel bands={expectationStages} color="#2a78d6" />
        </div>
        <div>
          <p className="mb-2 text-xs font-semibold tracking-wide text-neutral-400 uppercase dark:text-neutral-500">Real (este mês)</p>
          <ExpectationFunnel bands={realStages} color="#10b981" />
        </div>
      </div>
    </div>
  );
}
