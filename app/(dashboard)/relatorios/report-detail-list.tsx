"use client";

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { Avatar } from "@/components/avatar";

const TZ = "America/Campo_Grande";

type Tone = "default" | "good" | "bad" | "warn";

export type DetailRow = {
  id: string;
  /** Instante do encontro/tarefa (ISO) — agrupa por dia civil de MS. */
  at: string;
  title: string;
  subtitle?: string | null;
  /** Anotação da tarefa (até 2 linhas). */
  note?: string | null;
  /** Fatos curtos em linha pequena (prazo, etapa…), cada um com seu tom. */
  facts?: { text: string; tone?: Tone }[];
  /** Texto curto à direita (tipo, resultado). */
  meta?: string | null;
  /** Realce da `meta` (ex.: "Não compareceu" em vermelho). */
  tone?: Tone;
  href: string | null;
};

const TONE: Record<Tone, string> = {
  default: "text-neutral-500 dark:text-neutral-400",
  good: "text-emerald-700 dark:text-emerald-400",
  bad: "text-red-700 dark:text-red-400",
  warn: "text-amber-700 dark:text-amber-400",
};

/** HH:mm em Mato Grosso do Sul; null quando é meia-noite exata (data sem hora marcada, comum no histórico migrado). */
function timeOf(iso: string): string | null {
  const text = new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: TZ });
  return text === "00:00" ? null : text;
}

function dayKey(iso: string): string {
  return new Date(iso).toLocaleDateString("sv-SE", { timeZone: TZ });
}

function dayLabel(key: string): string {
  const today = new Date().toLocaleDateString("sv-SE", { timeZone: TZ });
  const yesterday = new Date(Date.now() - 86_400_000).toLocaleDateString("sv-SE", { timeZone: TZ });
  if (key === today) return "Hoje";
  if (key === yesterday) return "Ontem";
  const date = new Date(`${key}T12:00:00-04:00`);
  const sameYear = key.slice(0, 4) === today.slice(0, 4);
  const text = date.toLocaleDateString("pt-BR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone: TZ,
  });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Cabeçalho do painel: quem é, o período e quantos itens a lista tem. */
export function DetailHeader({
  name,
  photoUrl,
  periodLabel,
  countText,
}: {
  name: string;
  photoUrl: string | null;
  periodLabel: string;
  countText: string | null;
}) {
  return (
    <div className="flex items-center gap-3">
      <Avatar name={name} src={photoUrl} size="md" className="shrink-0" />
      <div className="min-w-0">
        <p className="truncate text-base font-semibold text-neutral-900 dark:text-neutral-100">{name}</p>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          {periodLabel}
          {countText ? <span className="text-neutral-400 dark:text-neutral-500"> · </span> : null}
          {countText ? <span className="font-medium tabular-nums text-neutral-700 dark:text-neutral-300">{countText}</span> : null}
        </p>
      </div>
    </div>
  );
}

/** Lista agrupada por dia, mais recente primeiro (as linhas já chegam ordenadas). */
export function DayGroupedList({ rows }: { rows: DetailRow[] }) {
  const groups: { key: string; rows: DetailRow[] }[] = [];
  for (const row of rows) {
    const key = dayKey(row.at);
    const last = groups[groups.length - 1];
    if (last && last.key === key) last.rows.push(row);
    else groups.push({ key, rows: [row] });
  }

  return (
    <div className="space-y-5">
      {groups.map((group) => (
        <section key={group.key}>
          <h3 className="flex items-baseline justify-between border-b border-neutral-200 pb-1.5 text-sm font-semibold text-neutral-800 dark:border-neutral-700 dark:text-neutral-200">
            {dayLabel(group.key)}
            <span className="text-xs font-normal tabular-nums text-neutral-400 dark:text-neutral-500">{group.rows.length}</span>
          </h3>
          <ul className="divide-y divide-neutral-100 dark:divide-neutral-800/70">
            {group.rows.map((row) => {
              const time = timeOf(row.at);
              const content = (
                <>
                  <span className="pt-0.5 text-[13px] leading-5 tabular-nums text-neutral-400 dark:text-neutral-500">{time ?? ""}</span>
                  <span className="min-w-0">
                    <span className="block truncate text-[15px] leading-5 font-semibold text-neutral-900 dark:text-neutral-100">{row.title}</span>
                    {row.subtitle && <span className="mt-0.5 block truncate text-[13px] leading-5 text-neutral-600 dark:text-neutral-300">{row.subtitle}</span>}
                    {row.note && <span className="mt-1 line-clamp-2 block text-[13px] leading-snug text-neutral-500 dark:text-neutral-400">{row.note}</span>}
                    {row.facts && row.facts.length > 0 && (
                      <span className="mt-1 flex flex-wrap items-center gap-x-1.5 text-xs leading-5 text-neutral-500 dark:text-neutral-400">
                        {row.facts.map((fact, i) => (
                          <span key={i} className="inline-flex items-center gap-1.5">
                            {i > 0 && <span aria-hidden className="text-neutral-300 dark:text-neutral-600">·</span>}
                            <span className={fact.tone ? TONE[fact.tone] : ""}>{fact.text}</span>
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                  <span className="flex items-start gap-1.5 pt-0.5">
                    {row.meta && <span className={`text-[13px] leading-5 font-medium whitespace-nowrap ${TONE[row.tone ?? "default"]}`}>{row.meta}</span>}
                    {row.href && (
                      <ArrowUpRight
                        className="mt-0.5 h-4 w-4 shrink-0 text-neutral-400 opacity-0 transition-opacity group-hover/row:opacity-100 group-focus-visible/row:opacity-100 [@media(hover:none)]:opacity-100"
                        strokeWidth={2}
                      />
                    )}
                  </span>
                </>
              );
              const className = "group/row -mx-2 grid grid-cols-[2.75rem_minmax(0,1fr)_auto] items-start gap-x-2 rounded-md px-2 py-2.5";
              return (
                <li key={row.id}>
                  {row.href ? (
                    // Nova aba: o relatório (filtros, rolagem, painel) fica como está.
                    <Link
                      href={row.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`${className} transition-colors hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-brand dark:hover:bg-neutral-800/60`}
                    >
                      {content}
                    </Link>
                  ) : (
                    <div className={className}>{content}</div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function DetailSkeleton() {
  return (
    <div className="space-y-2">
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="h-11 animate-pulse rounded-md bg-neutral-100 dark:bg-neutral-800/60" />
      ))}
    </div>
  );
}
