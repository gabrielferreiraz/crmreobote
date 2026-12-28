"use client";

import { useMemo, useState } from "react";
import { Search, Ticket } from "lucide-react";
import { formatCurrency } from "@/lib/format";
import type { CouponReport } from "@/lib/coupons";
import { ExportButton } from "./export-button";

/**
 * Aba "Cupons" de Relatórios (Dono e Gerente — a permissão é conferida no servidor,
 * ver getCouponReport em lib/coupons.ts; esta tela só recebe o que já foi liberado).
 * A busca filtra as linhas já carregadas: a lista é de uma organização, não de milhares.
 */
export function CouponsReport({ report }: { report: CouponReport }) {
  const [query, setQuery] = useState("");

  const visibleRows = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("pt-BR");
    return report.rows.filter((row) => !normalized || row.name.toLocaleLowerCase("pt-BR").includes(normalized));
  }, [query, report.rows]);

  const [year, month, day] = report.startDate.split("-");

  return (
    <div className="space-y-5">
      <div>
        <p className="text-[11px] font-semibold tracking-[0.14em] text-neutral-400 uppercase dark:text-neutral-500">Relatórios</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight text-neutral-900 sm:text-3xl dark:text-neutral-100">Cupons</h1>
        <p className="mt-2 max-w-2xl text-sm text-neutral-500 dark:text-neutral-400">
          Vendas ganhas desde {day}/{month}/{year}. A cada R$ 100 mil, 1 cupom; a partir de R$ 1 milhão, cada novo bloco de
          R$ 100 mil vale 2. Atualiza sozinho conforme as vendas mudam.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="card flex items-center gap-4 p-5">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300">
            <Ticket className="h-5 w-5" strokeWidth={2} />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">Cupons distribuídos</p>
            <p className="text-2xl font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">
              {report.totalCoupons.toLocaleString("pt-BR")}
            </p>
          </div>
        </div>
        <div className="card flex items-center gap-4 p-5">
          <div className="min-w-0">
            <p className="text-xs font-medium text-neutral-500 dark:text-neutral-400">Volume de vendas considerado</p>
            <p className="text-2xl font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">
              {formatCurrency(report.totalVolume)}
            </p>
          </div>
        </div>
      </div>

      <div className="card p-4 sm:p-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-neutral-400" strokeWidth={2} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Buscar consultor"
            aria-label="Buscar consultor"
            className="field-input w-full pl-9 text-base"
          />
        </div>
        <ExportButton endpoint="/api/reports/export/cupons" extra={{ q: query.trim() }} />
        </div>

        {visibleRows.length === 0 ? (
          <p className="py-10 text-center text-base text-neutral-500 dark:text-neutral-400">Nenhum consultor encontrado.</p>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[420px] text-base">
              <thead>
                <tr className="border-b border-neutral-200 text-left text-sm text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">
                  <th className="px-3 py-3 font-medium">Consultor</th>
                  <th className="px-3 py-3 text-right font-medium">Vendas acumuladas</th>
                  <th className="px-3 py-3 text-right font-medium">Cupons</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <tr
                    key={row.userId}
                    className="border-b border-neutral-100 transition-colors last:border-0 hover:bg-neutral-50 dark:border-neutral-900 dark:hover:bg-neutral-900/50"
                  >
                    <td className="px-3 py-3 font-medium text-neutral-900 dark:text-neutral-100">{row.name}</td>
                    <td className="px-3 py-3 text-right tabular-nums text-neutral-600 dark:text-neutral-300">{formatCurrency(row.volume)}</td>
                    <td className="px-3 py-3 text-right">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-sm font-semibold tabular-nums ${
                          row.coupons > 0
                            ? "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300"
                            : "text-neutral-400 dark:text-neutral-500"
                        }`}
                      >
                        <Ticket className="h-3.5 w-3.5" strokeWidth={2} />
                        {row.coupons}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
