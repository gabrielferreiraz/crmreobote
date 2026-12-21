"use client";

import Link from "next/link";
import { ChevronRight, Search, Users } from "lucide-react";
import { formatCurrency } from "@/lib/format";
import { Select } from "@/components/select";
import { brazilDateKey } from "@/lib/timezone";
import type { WonDealRow } from "@/lib/reports/won-deals";
import { dayInPeriod, monthLabel, searchable } from "@/lib/reports/wins-view";
import { WonDealSplitNote } from "../won-deal-split";

export type WinsSort = "data" | "valor";

type Row = WonDealRow & { day: string };

const sum = (list: Row[]) => list.reduce((total, r) => total + r.value, 0);

/** Negócios da pessoa no período: por mês (com subtotal) ou do maior pro menor valor. */
export function WinsList({
  items,
  period,
  pipelineId,
  showPipeline,
  currentMonth,
  query,
  sort,
  onlySplit,
  hasSplit,
  personName,
  onChange,
  onOpenDeal,
}: {
  items: WonDealRow[];
  period: string;
  pipelineId: string;
  showPipeline: boolean;
  currentMonth: string;
  query: string;
  sort: WinsSort;
  onlySplit: boolean;
  hasSplit: boolean;
  personName: string;
  onChange: (patch: Record<string, string | null>) => void;
  onOpenDeal: () => void;
}) {
  const splitFilter = onlySplit && hasSplit;
  const needle = searchable(query.trim());
  const inPeriod: Row[] = items
    .map((d) => ({ ...d, day: d.closedAt ? brazilDateKey(new Date(d.closedAt)) : "" }))
    .filter((d) => dayInPeriod(d.day, period) && (!pipelineId || d.pipelineId === pipelineId));
  const rows = inPeriod.filter(
    (d) =>
      (!splitFilter || d.split) &&
      (!needle ||
        searchable(
          `${d.contactName} ${d.name} ${d.creditType ?? ""} ${d.split?.others.map((o) => o.name).join(" ") ?? ""}`,
        ).includes(needle)),
  );
  const narrowed = splitFilter || !!needle;

  const groups: { key: string; label: string | null; rows: Row[] }[] = [];
  if (sort === "valor") {
    if (rows.length > 0) groups.push({ key: "valor", label: null, rows: [...rows].sort((a, b) => b.value - a.value) });
  } else {
    for (const row of rows) {
      const month = row.day.slice(0, 7);
      const last = groups[groups.length - 1];
      if (last?.key === month) last.rows.push(row);
      else groups.push({ key: month, label: month ? monthLabel(month, currentMonth) : "Sem data", rows: [row] });
    }
  }

  return (
    <section className="card overflow-hidden" aria-label={`Negócios ganhos de ${personName}`}>
      <div className="flex flex-wrap items-center gap-2 border-b border-neutral-100 p-3 dark:border-neutral-800">
        <label className="relative min-w-52 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-neutral-400" strokeWidth={2} />
          <input
            value={query}
            onChange={(e) => onChange({ q: e.target.value || null })}
            onKeyDown={(e) => {
              if (e.key === "Escape") onChange({ q: null });
            }}
            placeholder="Buscar cliente ou negócio"
            aria-label="Buscar cliente ou negócio"
            className="field-input w-full pl-9 text-sm"
          />
        </label>
        {hasSplit && (
          <button
            type="button"
            onClick={() => onChange({ divididos: onlySplit ? null : "1" })}
            aria-pressed={onlySplit}
            className={`btn-secondary btn-sm min-h-9 ${onlySplit ? "border-brand text-brand dark:border-brand" : ""}`}
          >
            <Users className="h-3.5 w-3.5" strokeWidth={2} />
            Só divididos
          </button>
        )}
        <Select
          value={sort}
          onChange={(value) => onChange({ ordem: value === "valor" ? "valor" : null })}
          options={[
            { value: "data", label: "Mais recentes" },
            { value: "valor", label: "Maior valor" },
          ]}
          ariaLabel="Ordenar"
          className="h-9 w-40 py-0 text-sm"
        />
      </div>

      {narrowed && rows.length > 0 && (
        <p
          className="border-b border-neutral-100 px-4 py-2 text-sm text-neutral-600 tabular-nums dark:border-neutral-800 dark:text-neutral-300"
          role="status"
        >
          {rows.length} de {inPeriod.length} negócios · {formatCurrency(sum(rows))}
        </p>
      )}

      {rows.length === 0 ? (
        <div className="p-10 text-center text-sm text-neutral-500 dark:text-neutral-400">
          {narrowed ? "Nenhum negócio com esse filtro." : `${personName.split(" ")[0]} não teve ganhos neste período.`}
          {(narrowed || period !== "all") && (
            <button
              type="button"
              className="mx-auto mt-2 block font-medium text-brand hover:underline"
              onClick={() => onChange(narrowed ? { q: null, divididos: null } : { periodo: null })}
            >
              {narrowed ? "Limpar filtro" : "Ver todo o histórico"}
            </button>
          )}
        </div>
      ) : (
        groups.map((group) => (
          <div key={group.key}>
            {group.label && (
              <div className="flex items-baseline justify-between gap-3 bg-neutral-50 px-4 py-2 text-sm dark:bg-neutral-800/50">
                <h3 className="font-semibold text-neutral-800 dark:text-neutral-100">{group.label}</h3>
                <p className="text-neutral-600 tabular-nums dark:text-neutral-300">
                  {group.rows.length} {group.rows.length === 1 ? "negócio" : "negócios"} · {formatCurrency(sum(group.rows))}
                </p>
              </div>
            )}
            <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {group.rows.map((d) => (
                <li key={d.id}>
                  <Link
                    href={`/negocios/${d.id}`}
                    prefetch={false}
                    onClick={onOpenDeal}
                    className="group flex items-start gap-3 px-4 py-3 transition-colors hover:bg-neutral-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand dark:hover:bg-neutral-800/50"
                  >
                    <span className="w-12 shrink-0 pt-0.5 text-sm text-neutral-500 tabular-nums dark:text-neutral-400">
                      {d.day ? `${d.day.slice(8)}/${d.day.slice(5, 7)}` : "—"}
                      {!group.label && d.day && <span className="block text-xs">{d.day.slice(0, 4)}</span>}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium break-words text-neutral-900 dark:text-neutral-100">{d.contactName}</span>
                      <span className="block text-sm break-words text-neutral-500 dark:text-neutral-400">
                        {[d.name !== d.contactName ? d.name : null, d.creditType, showPipeline ? d.pipelineName : null]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                      {d.split && <WonDealSplitNote split={d.split} />}
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block font-semibold whitespace-nowrap text-neutral-900 tabular-nums dark:text-neutral-100">
                        {formatCurrency(d.value)}
                      </span>
                      {d.grossValue !== null && d.grossValue !== d.value && (
                        <span className="block text-sm whitespace-nowrap text-neutral-500 tabular-nums dark:text-neutral-400">
                          Bruto {formatCurrency(d.grossValue)}
                        </span>
                      )}
                    </span>
                    <ChevronRight
                      className="mt-1 h-4 w-4 shrink-0 text-neutral-300 transition-colors group-hover:text-brand max-sm:hidden dark:text-neutral-600"
                      strokeWidth={2}
                    />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  );
}
