/**
 * Regras PURAS da tela "Negócios ganhos" (relatorios/ganhos): período, somas e
 * ranking a partir dos totais por dia. Sem banco, pra a tela trocar de
 * consultor/mês/funil na hora, sem ir ao servidor.
 */

import { brazilDateKey } from "@/lib/timezone";
import type { WonDealRow } from "@/lib/reports/won-deals";

/** Total de uma pessoa num dia e funil. Venda dividida entra só com a parte dela. */
export type WinsBucket = {
  /** "AAAA-MM-DD" no calendário de Campo Grande. */
  day: string;
  pipelineId: string;
  count: number;
  value: number;
  gross: number;
  splitCount: number;
  splitValue: number;
};

export type WinsPerson = {
  id: string;
  name: string;
  photoUrl: string | null;
  active: boolean;
  team: string | null;
  buckets: WinsBucket[];
};

export type WinsTotals = Omit<WinsBucket, "day" | "pipelineId">;

function isRealDay(day: string): boolean {
  const date = new Date(`${day}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(day);
}

/** Período de datas escolhidas ("AAAA-MM-DD_AAAA-MM-DD") → as duas pontas; null nos outros períodos. */
export function periodRange(period: string): { from: string; to: string } | null {
  const [from, to, ...rest] = period.split("_");
  return rest.length === 0 && to && isRealDay(from) && isRealDay(to) && from <= to ? { from, to } : null;
}

/** "all", "AAAA", "AAAA-MM" ou "AAAA-MM-DD_AAAA-MM-DD". */
export function normalizePeriod(raw: string | null | undefined): string {
  return raw && (/^\d{4}(-(0[1-9]|1[0-2]))?$/.test(raw) || periodRange(raw)) ? raw : "all";
}

export function dayInPeriod(day: string, period: string): boolean {
  if (period === "all") return true;
  const range = periodRange(period);
  return range ? day >= range.from && day <= range.to : day.startsWith(`${period}-`);
}

/** O mês tem algum dia dentro do período? (destaque das colunas do gráfico) */
export function monthTouchesPeriod(month: string, period: string): boolean {
  const range = periodRange(period);
  if (range) return month >= range.from.slice(0, 7) && month <= range.to.slice(0, 7);
  return period === "all" || month === period || month.startsWith(`${period}-`);
}

export function sumBuckets(buckets: WinsBucket[], period: string, pipelineId: string): WinsTotals {
  const total: WinsTotals = { count: 0, value: 0, gross: 0, splitCount: 0, splitValue: 0 };
  for (const b of buckets) {
    if (!dayInPeriod(b.day, period) || (pipelineId && b.pipelineId !== pipelineId)) continue;
    total.count += b.count;
    total.value += b.value;
    total.gross += b.gross;
    total.splitCount += b.splitCount;
    total.splitValue += b.splitValue;
  }
  const cents = (n: number) => Math.round(n * 100) / 100;
  return { ...total, value: cents(total.value), gross: cents(total.gross), splitValue: cents(total.splitValue) };
}

/** Maior valor primeiro, mesma ordem do ranking do relatório. */
export function rankPeople(people: WinsPerson[], period: string, pipelineId: string) {
  return people
    .map((person) => ({ person, totals: sumBuckets(person.buckets, period, pipelineId) }))
    .sort(
      (a, b) =>
        b.totals.value - a.totals.value ||
        b.totals.count - a.totals.count ||
        a.person.name.localeCompare(b.person.name, "pt-BR"),
    );
}

export function addMonths(month: string, delta: number): string {
  const [year, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(year, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Os 12 meses do gráfico: os últimos 12, ou o ano inteiro quando o período é um
 * ano ou termina antes disso.
 */
export function chartMonths(period: string, currentMonth: string): string[] {
  const last12 = Array.from({ length: 12 }, (_, i) => addMonths(currentMonth, i - 11));
  const range = periodRange(period);
  const month = range ? range.to.slice(0, 7) : period;
  if (month === "all" || last12.includes(month) || (range && month > currentMonth)) return last12;
  const year = month.slice(0, 4);
  return Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
}

const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];

/** "Novembro" no ano corrente, "Novembro de 2025" nos outros. */
export function monthLabel(month: string, currentMonth: string): string {
  const [year, m] = month.split("-");
  const name = MONTHS[Number(m) - 1];
  return year === currentMonth.slice(0, 4) ? name : `${name} de ${year}`;
}

/** Nome do período pra mostrar na tela. */
export function periodLabel(period: string, currentMonth: string): string {
  if (period === "all") return "Todo o histórico";
  const range = periodRange(period);
  if (range) {
    const br = (day: string) => day.split("-").reverse().join("/");
    return range.from === range.to ? br(range.from) : `${br(range.from)} a ${br(range.to)}`;
  }
  return period.length === 4 ? period : monthLabel(period, currentMonth);
}

export function shortMonth(month: string): string {
  return MONTHS[Number(month.slice(5)) - 1].slice(0, 3);
}

/** Busca sem depender de acento nem maiúscula. */
export function searchable(text: string): string {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

export type WinsSort = "data" | "valor";

/** Negócios de uma pessoa recortados pela tela: período e funil (`inPeriod`), depois busca e "só divididos" (`rows`). */
export function filterWonDeals(
  items: WonDealRow[],
  { period, pipelineId, query, onlySplit }: { period: string; pipelineId: string; query: string; onlySplit: boolean },
) {
  const needle = searchable(query.trim());
  const inPeriod = items
    .map((d) => ({ ...d, day: d.closedAt ? brazilDateKey(new Date(d.closedAt)) : "" }))
    .filter((d) => dayInPeriod(d.day, period) && (!pipelineId || d.pipelineId === pipelineId));
  const rows = inPeriod.filter(
    (d) =>
      (!onlySplit || d.split) &&
      (!needle ||
        searchable(`${d.contactName} ${d.name} ${d.creditType ?? ""} ${d.split?.others.map((o) => o.name).join(" ") ?? ""}`).includes(needle)),
  );
  return { inPeriod, rows };
}
