/**
 * Prazo de uma tarefa em palavras + urgência, para a lista de tarefas do
 * negócio ("Atrasada · ontem às 09:00", "Hoje às 14:00", "Amanhã às 09:00").
 * Função PURA, no fuso de Campo Grande (America/Campo_Grande, UTC-4):
 *
 *   node --experimental-strip-types --test scripts/test-next-step.ts
 *
 * Tarefa sem horário é salva às 00:00 — vale pelo dia todo: só fica
 * "atrasada" no dia seguinte, e o texto não mostra hora.
 */

export type TaskDueTone = "overdue" | "today" | "tomorrow" | "upcoming" | "none";

const TZ = "America/Campo_Grande";
const DAY_MS = 24 * 60 * 60 * 1000;
const WEEKDAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

function parts(date: Date) {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? "";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return { key: `${get("year")}-${get("month")}-${get("day")}`, year: get("year"), day: get("day"), month: get("month"), time: `${hour}:${get("minute")}` };
}

function dayDiff(fromKey: string, toKey: string): number {
  return Math.round((Date.parse(toKey) - Date.parse(fromKey)) / DAY_MS);
}

export function describeTaskDue(
  dueAt: string | Date | null | undefined,
  now: Date = new Date(),
): { tone: TaskDueTone; label: string } {
  if (!dueAt) return { tone: "none", label: "Sem prazo" };
  const due = new Date(dueAt);
  if (Number.isNaN(due.getTime())) return { tone: "none", label: "Sem prazo" };

  const d = parts(due);
  const today = parts(now);
  const allDay = d.time === "00:00";
  const diff = dayDiff(today.key, d.key);
  const at = allDay ? "" : ` às ${d.time}`;
  const weekday = WEEKDAYS[new Date(`${d.key}T12:00:00Z`).getUTCDay()];

  let when: string;
  if (diff === 0) when = `hoje${at}`;
  else if (diff === 1) when = `amanhã${at}`;
  else if (diff === -1) when = `ontem${at}`;
  else if (Math.abs(diff) < 7) when = `${weekday}, ${d.day}/${d.month}${at}`;
  else when = `${d.day}/${d.month}${d.year === today.year ? "" : `/${d.year}`}${at}`;

  const overdue = allDay ? diff < 0 : due.getTime() < now.getTime();
  if (overdue) return { tone: "overdue", label: `Atrasada · ${when}` };
  const capitalized = when.charAt(0).toUpperCase() + when.slice(1);
  if (diff === 0) return { tone: "today", label: capitalized };
  if (diff === 1) return { tone: "tomorrow", label: capitalized };
  return { tone: "upcoming", label: capitalized };
}

/** Pendentes primeiro as atrasadas/mais próximas; sem prazo por último. */
export function sortPendingTasks<T extends { dueAt: string | Date | null }>(tasks: T[]): T[] {
  return [...tasks].sort((a, b) => {
    if (!a.dueAt && !b.dueAt) return 0;
    if (!a.dueAt) return 1;
    if (!b.dueAt) return -1;
    return new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime();
  });
}
