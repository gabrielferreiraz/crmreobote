"use client";

import { formatCurrency, formatCurrencyCompact } from "@/lib/format";
import { monthTouchesPeriod, monthLabel, shortMonth, sumBuckets, type WinsBucket } from "@/lib/reports/wins-view";

const PLOT_HEIGHT = 112;

/** Valor ganho mês a mês, com o número em cada coluna. Clicar num mês filtra a tela. */
export function MonthlyWinsChart({
  months,
  buckets,
  pipelineId,
  period,
  currentMonth,
  onSelect,
}: {
  months: string[];
  buckets: WinsBucket[];
  pipelineId: string;
  period: string;
  currentMonth: string;
  onSelect: (month: string) => void;
}) {
  const bars = months.map((month) => ({ month, ...sumBuckets(buckets, month, pipelineId) }));
  const max = Math.max(...bars.map((b) => b.value));
  const withSales = bars.filter((b) => b.value > 0);
  const best = withSales.find((b) => b.value === max);
  const average = withSales.length > 0 ? withSales.reduce((sum, b) => sum + b.value, 0) / withSales.length : 0;

  const first = months[0];
  const last = months[months.length - 1];
  const range =
    first.slice(0, 4) === last.slice(0, 4)
      ? first.slice(0, 4)
      : `${shortMonth(first)} ${first.slice(0, 4)} a ${shortMonth(last)} ${last.slice(0, 4)}`;

  return (
    <section className="card p-4 sm:p-5" aria-label="Valor ganho por mês">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
          Valor ganho por mês <span className="font-normal text-neutral-500 dark:text-neutral-400">· {range}</span>
        </h3>
        {best && withSales.length > 1 && (
          <p className="text-sm text-neutral-500 tabular-nums dark:text-neutral-400">
            Melhor mês: <span className="font-medium text-neutral-800 dark:text-neutral-200">{monthLabel(best.month, currentMonth)}</span>
            {" · "}Média por mês com venda:{" "}
            <span className="font-medium text-neutral-800 dark:text-neutral-200">{formatCurrencyCompact(average)}</span>
          </p>
        )}
      </div>

      <div className="mt-4 flex gap-0.5 sm:gap-1">
        {bars.map((b) => {
          const chosen = b.month === period;
          const inPeriod = monthTouchesPeriod(b.month, period);
          const count = `${b.count} ${b.count === 1 ? "negócio" : "negócios"}`;
          const description = `${monthLabel(b.month, currentMonth)}: ${formatCurrency(b.value)}, ${count}`;
          return (
            <button
              key={b.month}
              type="button"
              onClick={() => onSelect(b.month)}
              // Mês sem venda não tem o que filtrar; se já é o escolhido, continua clicável pra sair dele.
              disabled={b.count === 0 && !chosen}
              aria-pressed={chosen}
              aria-label={description}
              title={b.count > 0 ? description : undefined}
              className="group min-w-0 flex-1 rounded-md pb-1 text-center focus-visible:outline-2 focus-visible:outline-brand"
            >
              <span
                className="flex flex-col items-center justify-end border-b border-neutral-200 dark:border-neutral-700"
                style={{ height: PLOT_HEIGHT + 24 }}
              >
                {b.month <= currentMonth && (
                  <span
                    className={`mb-1 text-xs whitespace-nowrap tabular-nums max-sm:hidden ${
                      b.value === 0
                        ? "text-neutral-400 dark:text-neutral-500"
                        : inPeriod
                          ? "font-semibold text-neutral-800 dark:text-neutral-100"
                          : "text-neutral-500 group-hover:text-neutral-800 dark:text-neutral-400 dark:group-hover:text-neutral-100"
                    }`}
                  >
                    {b.value === 0 ? "0" : formatCurrencyCompact(b.value).replace(/^R\$\s/, "")}
                  </span>
                )}
                <span
                  className={`w-4/5 max-w-11 rounded-t bg-brand transition-[height,opacity] duration-300 ease-smooth motion-reduce:transition-none ${
                    inPeriod ? "group-hover:opacity-80" : "opacity-30 group-hover:opacity-60"
                  }`}
                  style={{ height: b.value > 0 ? Math.max(3, (b.value / max) * PLOT_HEIGHT) : 0 }}
                />
              </span>
              <span
                className={`mt-1.5 block text-xs ${
                  chosen ? "font-semibold text-neutral-900 dark:text-neutral-100" : "text-neutral-600 dark:text-neutral-300"
                }`}
              >
                {shortMonth(b.month)}
              </span>
              <span className="hidden min-h-4 text-xs whitespace-nowrap text-neutral-500 tabular-nums xl:block dark:text-neutral-400">
                {b.count > 0 && count}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
