"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { Avatar } from "@/components/avatar";
import { DateRangeField } from "@/components/date-range-calendar";
import { Select } from "@/components/select";
import { formatCurrency, formatCurrencyCompact } from "@/lib/format";
import type { WonDealRow, WonDealsResult } from "@/lib/reports/won-deals";
import {
  addMonths,
  chartMonths,
  monthLabel,
  normalizePeriod,
  periodLabel,
  periodRange,
  rankPeople,
  searchable,
  sumBuckets,
  type WinsPerson,
} from "@/lib/reports/wins-view";
import { currentUrl, restoreScroll, scrollContainer, takeReportReturnUrl } from "../report-return";
import { MonthlyWinsChart } from "./monthly-wins-chart";
import { ExportButton } from "../export-button";
import { WinsList, type WinsSort } from "./wins-list";

const SCROLL_KEY = "crm:relatorios:ganhos-scroll";
const PREFETCH_DELAY_MS = 120;

type Loaded = WonDealRow[] | "error";

export function WinsBrowser({
  people,
  pipelines,
  currentMonth,
  initialId,
  initialItems,
}: {
  people: WinsPerson[];
  pipelines: { id: string; name: string }[];
  currentMonth: string;
  initialId: string | null;
  initialItems: WonDealRow[];
}) {
  const router = useRouter();
  const params = useSearchParams();

  // Tudo que a pessoa escolhe mora na URL: recarregar, compartilhar ou voltar
  // de um negócio reabre exatamente a mesma tela.
  const period = normalizePeriod(params.get("periodo"));
  const pipelineId = pipelines.find((p) => p.id === params.get("funil"))?.id ?? "";
  const selected = people.find((p) => p.id === params.get("consultor")) ?? people.find((p) => p.id === initialId) ?? null;
  const selectedId = selected?.id ?? null;
  const query = params.get("q") ?? "";
  const sort: WinsSort = params.get("ordem") === "valor" ? "valor" : "data";
  const onlySplit = params.get("divididos") === "1";
  const status: StatusFilter = params.get("situacao") === "ativos" ? "ativos" : params.get("situacao") === "inativos" ? "inativos" : "todos";
  const teams = Array.from(new Set(people.flatMap((p) => (p.team ? [p.team] : [])))).sort((a, b) => a.localeCompare(b, "pt-BR"));
  const team = teams.find((t) => t === params.get("equipe")) ?? "";

  function update(patch: Record<string, string | null>) {
    const next = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    window.history.replaceState(null, "", `${window.location.pathname}${next.size ? `?${next}` : ""}`);
  }

  // ── Histórico de cada consultor: fica guardado depois de aberto (ou de passar o mouse) ──
  const [loaded, setLoaded] = useState<Record<string, Loaded>>(() => (initialId ? { [initialId]: initialItems } : {}));
  const requested = useRef(new Set(initialId ? [initialId] : []));
  const load = useCallback((id: string) => {
    if (requested.current.has(id)) return;
    requested.current.add(id);
    fetch(`/api/reports/won-deals?ownerId=${encodeURIComponent(id)}&all=1`)
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as WonDealsResult;
        setLoaded((prev) => ({ ...prev, [id]: data.items }));
      })
      .catch(() => {
        requested.current.delete(id);
        setLoaded((prev) => ({ ...prev, [id]: "error" }));
      });
  }, [setLoaded]);

  useEffect(() => {
    if (selectedId) load(selectedId);
  }, [selectedId, load]);

  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function cancelPrefetch() {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
  }
  function prefetch(id: string) {
    cancelPrefetch();
    hoverTimer.current = setTimeout(() => load(id), PREFETCH_DELAY_MS);
  }

  // ── Lista de consultores ──
  const [peopleQuery, setPeopleQuery] = useState("");
  const [showIdle, setShowIdle] = useState(false);
  const needle = searchable(peopleQuery.trim());
  const scoped = rankPeople(people, period, pipelineId).filter(
    (r) => (!team || r.person.team === team) && (!needle || searchable(`${r.person.name} ${r.person.team ?? ""}`).includes(needle)),
  );
  const statusCounts: Record<StatusFilter, number> = {
    todos: scoped.length,
    ativos: scoped.filter((r) => r.person.active).length,
    inativos: scoped.filter((r) => !r.person.active).length,
  };
  const listed = scoped.filter((r) => status === "todos" || r.person.active === (status === "ativos"));
  const sellers = listed.filter((r) => r.totals.count > 0);
  const idle = listed.filter((r) => r.totals.count === 0);
  // Quem não vendeu no período fica recolhido, a não ser que seja o que a pessoa procura.
  const idleOpen = showIdle || !!needle || sellers.length === 0 || idle.some((r) => r.person.id === selectedId);
  const navigable = [...sellers, ...(idleOpen ? idle : [])];
  const position = navigable.findIndex((r) => r.person.id === selectedId);
  const topValue = sellers[0]?.totals.value ?? 0;
  const hasPeopleNav = people.length > 1;

  const detailRef = useRef<HTMLDivElement>(null);
  function select(id: string) {
    cancelPrefetch();
    if (id === selectedId) return;
    update({ consultor: id, q: null, divididos: null });
    // Trocou no meio de uma lista longa: mostra o novo consultor do começo.
    const el = detailRef.current;
    const main = scrollContainer();
    if (el && main && el.getBoundingClientRect().top < main.getBoundingClientRect().top) {
      el.scrollIntoView({ block: "start" });
    }
  }

  // ── Voltar de um negócio: mesma rolagem ──
  const ready = selectedId ? !!loaded[selectedId] : true;
  useEffect(() => {
    if (!ready) return;
    try {
      const saved = JSON.parse(sessionStorage.getItem(SCROLL_KEY) ?? "null") as { url: string; top: number } | null;
      sessionStorage.removeItem(SCROLL_KEY);
      if (saved?.url === currentUrl()) restoreScroll(saved.top);
    } catch {
      // Sem memória de rolagem, a tela abre do topo.
    }
  }, [ready]);
  function rememberScroll() {
    try {
      sessionStorage.setItem(SCROLL_KEY, JSON.stringify({ url: currentUrl(), top: scrollContainer()?.scrollTop ?? 0 }));
    } catch {
      // Idem.
    }
  }

  const backButton = (
    <button
      type="button"
      onClick={() => router.push(takeReportReturnUrl())}
      className="-ml-2 inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
    >
      <ArrowLeft className="h-4 w-4" strokeWidth={2} />
      Voltar ao relatório
    </button>
  );

  if (!selected) {
    return (
      <div className="space-y-5 pb-8">
        {backButton}
        <div className="card p-10 text-center text-sm text-neutral-500 dark:text-neutral-400">Nenhum consultor para mostrar.</div>
      </div>
    );
  }

  const totals = sumBuckets(selected.buckets, period, pipelineId);
  const rank = sellers.findIndex((r) => r.person.id === selected.id) + 1;
  const periodText = periodLabel(period, currentMonth);
  const customRange = periodRange(period);

  const year = currentMonth.slice(0, 4);
  const quickPeriods = [
    { key: "all", label: "Todo o histórico" },
    { key: year, label: `Este ano (${year})` },
    ...[0, 1, 2, 3].map((n) => {
      const month = addMonths(currentMonth, -n);
      return { key: month, label: monthLabel(month, currentMonth) };
    }),
  ];
  const pastYears = Array.from(new Set(people.flatMap((p) => p.buckets.map((b) => b.day.slice(0, 4)))))
    .filter((y) => y && y !== year)
    .sort()
    .reverse();
  // Mês escolhido no gráfico, fora dos atalhos: ganha a própria pílula pra dar pra ver e tirar.
  const hasOwnPill = !customRange && !quickPeriods.some((q) => q.key === period) && !pastYears.includes(period);
  const usedPipelines = pipelines.filter((p) => people.some((person) => person.buckets.some((b) => b.pipelineId === p.id)));
  const setPeriod = (key: string) => update({ periodo: key === "all" ? null : key });
  const pill = (on: boolean) =>
    `inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${
      on
        ? "border-brand bg-brand text-white dark:text-neutral-950"
        : "border-neutral-200 bg-white text-neutral-700 hover:border-neutral-300 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800"
    }`;

  function personRow({ person, totals: t }: (typeof listed)[number], rankNumber: number | null) {
    const isSelected = person.id === selectedId;
    return (
      <li key={person.id}>
        <button
          type="button"
          onClick={() => select(person.id)}
          onMouseEnter={() => prefetch(person.id)}
          onMouseLeave={cancelPrefetch}
          onFocus={() => prefetch(person.id)}
          onBlur={cancelPrefetch}
          aria-current={isSelected ? "true" : undefined}
          className={`flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-brand ${
            isSelected ? "bg-brand/10 dark:bg-brand/20" : "hover:bg-neutral-50 dark:hover:bg-neutral-800/60"
          }`}
        >
          <span className="w-5 shrink-0 text-center text-xs font-semibold text-neutral-500 tabular-nums dark:text-neutral-400">
            {rankNumber ?? ""}
          </span>
          <span className={person.active ? "" : "opacity-60 grayscale"}>
            <Avatar name={person.name} src={person.photoUrl} size="md" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span
                className={`truncate text-sm ${isSelected ? "font-semibold text-brand" : "font-medium text-neutral-900 dark:text-neutral-100"}`}
              >
                {person.name}
              </span>
              {!person.active && <InactiveTag />}
            </span>
            <span className="flex items-baseline justify-between gap-2 text-sm text-neutral-600 tabular-nums dark:text-neutral-300">
              {t.count > 0 ? (
                <>
                  {formatCurrencyCompact(t.value)}
                  <span className="text-xs text-neutral-500 dark:text-neutral-400">
                    {t.count} {t.count === 1 ? "negócio" : "negócios"}
                  </span>
                </>
              ) : (
                <span className="text-neutral-500 dark:text-neutral-400">Sem ganhos</span>
              )}
            </span>
            <span className="mt-1 block h-1 overflow-hidden rounded-full bg-neutral-100 dark:bg-neutral-800" aria-hidden="true">
              <span
                className="block h-full rounded-full bg-brand transition-[width] duration-300 ease-smooth motion-reduce:transition-none"
                style={{ width: `${topValue > 0 ? (t.value / topValue) * 100 : 0}%` }}
              />
            </span>
          </span>
        </button>
      </li>
    );
  }

  const peopleFilters = (
    <div className="space-y-2">
      <div role="radiogroup" aria-label="Situação" className="grid grid-cols-3 gap-0.5 rounded-lg bg-neutral-100 p-0.5 dark:bg-neutral-800">
        {STATUS_OPTIONS.map((opt) => (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={status === opt.value}
            onClick={() => update({ situacao: opt.value === "todos" ? null : opt.value })}
            className={`h-8 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
              status === opt.value
                ? "bg-white text-neutral-900 shadow-sm dark:bg-neutral-950 dark:text-white"
                : "text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
            }`}
          >
            {opt.label} <span className="tabular-nums opacity-60">{statusCounts[opt.value]}</span>
          </button>
        ))}
      </div>
      {teams.length > 1 && (
        <Select
          value={team}
          onChange={(t) => update({ equipe: t || null })}
          options={[{ value: "", label: "Todas as equipes" }, ...teams.map((t) => ({ value: t, label: t }))]}
          ariaLabel="Equipe"
          className="h-9 w-full py-0 text-sm"
        />
      )}
    </div>
  );

  const current = loaded[selected.id];

  return (
    <div className="space-y-5 pb-8">
      <div>
        {backButton}
        <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">Negócios ganhos</h1>
          <ExportButton
            endpoint="/api/reports/export/ganhos"
            extra={{ consultor: selected.id, busca: peopleQuery.trim() }}
          />
        </div>
      </div>

      {/* Período e funil valem pra tela toda: lista de consultores e detalhe. */}
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Período e funil">
        <div className="scrollbar-none -mx-4 flex max-w-[calc(100%+2rem)] items-center gap-2 overflow-x-auto px-4 py-1 lg:mx-0 lg:max-w-full lg:px-1">
        {quickPeriods.map((q) => (
          <button key={q.key} type="button" onClick={() => setPeriod(q.key)} aria-pressed={period === q.key} className={pill(period === q.key)}>
            {q.label}
          </button>
        ))}
        {hasOwnPill && (
          <button type="button" onClick={() => setPeriod("all")} className={pill(true)} aria-label={`Tirar o período ${periodText}`}>
            {periodText}
            <X className="h-3.5 w-3.5" strokeWidth={2.25} />
          </button>
        )}
        </div>
        {/* Fora da fileira que rola: o calendário abre por baixo e não pode ser cortado por ela. */}
        <DateRangeField
          from={customRange?.from ?? ""}
          to={customRange?.to ?? ""}
          onSelect={({ from, to }) => setPeriod(from && to ? `${from}_${to}` : "all")}
          placeholder="Escolher datas"
          className={`h-9 w-auto py-0 text-sm ${customRange ? "border-brand dark:border-brand" : ""}`}
        />
        {pastYears.length > 0 && (
          <Select
            value={pastYears.includes(period) ? period : ""}
            onChange={setPeriod}
            options={pastYears.map((y) => ({ value: y, label: y }))}
            placeholder="Outros anos"
            ariaLabel="Outros anos"
            className="h-9 w-36 shrink-0 py-0 text-sm"
          />
        )}
        {usedPipelines.length > 1 && (
          <Select
            value={pipelineId}
            onChange={(id) => update({ funil: id || null })}
            options={[{ value: "", label: "Todos os funis" }, ...usedPipelines.map((p) => ({ value: p.id, label: p.name }))]}
            ariaLabel="Funil"
            className="h-9 w-52 shrink-0 py-0 text-sm"
          />
        )}
      </div>

      <div className={hasPeopleNav ? "grid grid-cols-1 items-start gap-5 lg:grid-cols-[18rem_minmax(0,1fr)] xl:grid-cols-[20rem_minmax(0,1fr)]" : ""}>
        {hasPeopleNav && (
          <>
            <div className="min-w-0 lg:hidden">{peopleFilters}</div>
            {/* Celular: fileira de fotos que rola de lado. */}
            <nav aria-label="Consultores" className="scrollbar-none -mx-4 flex min-w-0 gap-1 overflow-x-auto px-4 lg:hidden">
              {listed.map(({ person, totals: t }) => {
                const isSelected = person.id === selectedId;
                return (
                  <button
                    key={person.id}
                    type="button"
                    onClick={() => select(person.id)}
                    aria-current={isSelected ? "true" : undefined}
                    aria-label={`${person.name}, ${t.count} ${t.count === 1 ? "negócio" : "negócios"}`}
                    className={`flex w-20 shrink-0 flex-col items-center gap-1 rounded-lg px-1 py-2 ${isSelected ? "bg-brand/10 dark:bg-brand/20" : ""}`}
                  >
                    <span className={person.active ? "" : "opacity-60 grayscale"}>
                      <Avatar name={person.name} src={person.photoUrl} size="lg" />
                    </span>
                    <span
                      className={`w-full truncate text-center text-xs ${isSelected ? "font-semibold text-brand" : "text-neutral-700 dark:text-neutral-300"}`}
                    >
                      {person.name.split(" ")[0]}
                    </span>
                    <span className="text-xs text-neutral-500 tabular-nums dark:text-neutral-400">{t.count}</span>
                  </button>
                );
              })}
            </nav>

            <aside className="card sticky top-2 hidden max-h-[calc(100dvh-7rem)] flex-col p-3 lg:flex" aria-label="Consultores">
              <div className="flex items-baseline justify-between px-1">
                <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Consultores</h2>
                <span className="text-xs text-neutral-500 dark:text-neutral-400">{periodText}</span>
              </div>
              <label className="relative mt-2 block">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-neutral-400" strokeWidth={2} />
                <input
                  value={peopleQuery}
                  onChange={(e) => setPeopleQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && navigable[0]) select(navigable[0].person.id);
                    if (e.key === "Escape") setPeopleQuery("");
                  }}
                  placeholder="Buscar consultor ou equipe"
                  aria-label="Buscar consultor ou equipe"
                  className="field-input w-full pl-9 text-sm"
                />
              </label>
              <div className="mt-2">{peopleFilters}</div>
              <div className="scrollbar-thin -mx-1 mt-2 min-h-0 flex-1 overflow-y-auto px-1">
                <ol className="space-y-0.5">{sellers.map((r, i) => personRow(r, i + 1))}</ol>
                {listed.length === 0 && (
                  <p className="py-6 text-center text-sm text-neutral-500 dark:text-neutral-400">Ninguém encontrado.</p>
                )}
                {idle.length > 0 && (
                  <div className={sellers.length > 0 ? "mt-2 border-t border-neutral-100 pt-2 dark:border-neutral-800" : ""}>
                    <button
                      type="button"
                      onClick={() => setShowIdle((v) => !v)}
                      aria-expanded={idleOpen}
                      className="w-full rounded-md px-2 py-2 text-left text-xs font-medium text-neutral-500 hover:bg-neutral-50 dark:text-neutral-400 dark:hover:bg-neutral-800/60"
                    >
                      Sem vendas no período ({idle.length}) {idleOpen ? "▴" : "▾"}
                    </button>
                    {idleOpen && <ol className="space-y-0.5">{idle.map((r) => personRow(r, null))}</ol>}
                  </div>
                )}
              </div>
            </aside>
          </>
        )}

        <div ref={detailRef} className="min-w-0 scroll-mt-2 space-y-5">
          <div className="flex items-center gap-4">
            <Avatar name={selected.name} src={selected.photoUrl} size="lg" />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">{selected.name}</h2>
              <p className="text-sm text-neutral-500 dark:text-neutral-400">
                {[
                  periodText,
                  hasPeopleNav && rank > 0 ? `${rank}º em valor` : null,
                  selected.team,
                  selected.active ? null : "Inativo",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            {hasPeopleNav && (
              <div className="hidden shrink-0 gap-1 lg:flex">
                <button
                  type="button"
                  className="icon-btn disabled:opacity-40"
                  disabled={position <= 0}
                  onClick={() => select(navigable[position - 1].person.id)}
                  aria-label="Consultor anterior"
                  title={navigable[position - 1]?.person.name}
                >
                  <ChevronLeft className="h-5 w-5" strokeWidth={2} />
                </button>
                <button
                  type="button"
                  className="icon-btn disabled:opacity-40"
                  disabled={position === -1 || position >= navigable.length - 1}
                  onClick={() => select(navigable[position + 1].person.id)}
                  aria-label="Próximo consultor"
                  title={navigable[position + 1]?.person.name}
                >
                  <ChevronRight className="h-5 w-5" strokeWidth={2} />
                </button>
              </div>
            )}
          </div>

          <dl className="card grid grid-cols-1 divide-y divide-neutral-100 sm:grid-cols-[1.3fr_1fr_1fr] sm:divide-x sm:divide-y-0 dark:divide-neutral-800">
            <Figure
              label="Total ganho"
              value={formatCurrency(totals.value)}
              hint={totals.gross > 0 && totals.gross !== totals.value ? `Bruto ${formatCurrency(totals.gross)}` : null}
            />
            <Figure
              label="Negócios"
              value={totals.count.toLocaleString("pt-BR")}
              hint={
                totals.splitCount > 0
                  ? `${totals.splitCount} ${totals.splitCount === 1 ? "dividido" : "divididos"}, parte de ${formatCurrency(totals.splitValue)}`
                  : null
              }
            />
            <Figure label="Ticket médio" value={totals.count > 0 ? formatCurrency(totals.value / totals.count) : "—"} hint={null} />
          </dl>

          <MonthlyWinsChart
            months={chartMonths(period, currentMonth)}
            buckets={selected.buckets}
            pipelineId={pipelineId}
            period={period}
            currentMonth={currentMonth}
            onSelect={(month) => setPeriod(month === period ? "all" : month)}
          />

          {current === "error" ? (
            <div className="card flex flex-wrap items-center justify-between gap-3 p-5 text-sm text-neutral-700 dark:text-neutral-300">
              Não deu para carregar os negócios de {selected.name}.
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => {
                  setLoaded((prev) => Object.fromEntries(Object.entries(prev).filter(([id]) => id !== selected.id)));
                  load(selected.id);
                }}
              >
                Tentar de novo
              </button>
            </div>
          ) : !current ? (
            <div className="card space-y-3 p-4" aria-busy="true" aria-label="Carregando negócios">
              {Array.from({ length: Math.min(6, Math.max(1, totals.count)) }, (_, i) => (
                <div key={i} className="animate-skeleton-shimmer h-12 rounded-md" />
              ))}
            </div>
          ) : (
            <WinsList
              items={current}
              period={period}
              pipelineId={pipelineId}
              showPipeline={usedPipelines.length > 1 && !pipelineId}
              currentMonth={currentMonth}
              query={query}
              sort={sort}
              onlySplit={onlySplit}
              hasSplit={totals.splitCount > 0}
              personName={selected.name}
              onChange={update}
              onOpenDeal={rememberScroll}
            />
          )}
        </div>
      </div>
    </div>
  );
}

type StatusFilter = "todos" | "ativos" | "inativos";

const STATUS_OPTIONS: { value: StatusFilter; label: string }[] = [
  { value: "todos", label: "Todos" },
  { value: "ativos", label: "Ativos" },
  { value: "inativos", label: "Inativos" },
];

function InactiveTag() {
  return (
    <span className="shrink-0 rounded bg-neutral-200 px-1 py-px text-[10px] font-semibold text-neutral-600 uppercase dark:bg-neutral-700 dark:text-neutral-300">
      Inativo
    </span>
  );
}

function Figure({ label, value, hint }: { label: string; value: string; hint: string | null }) {
  return (
    <div className="min-w-0 px-5 py-4">
      <dt className="text-sm text-neutral-500 dark:text-neutral-400">{label}</dt>
      <dd>
        <span className="mt-0.5 block text-2xl font-semibold tracking-tight break-words text-neutral-900 tabular-nums dark:text-neutral-100">
          {value}
        </span>
        {hint && <span className="mt-0.5 block text-sm text-neutral-500 tabular-nums dark:text-neutral-400">{hint}</span>}
      </dd>
    </div>
  );
}
