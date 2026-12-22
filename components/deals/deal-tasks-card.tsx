"use client";

/**
 * Cartão "Tarefas" do negócio (pedido do usuário, 12/2026): cada pendente com
 * o tipo, QUANDO em palavras e cor pela urgência (atrasada / hoje / amanhã),
 * e um botão "Concluir" à vista — antes era só uma caixinha de seleção com
 * "Prazo: 24/12, 09:00" em cinza. Concluídas ficam recolhidas embaixo, com
 * "Reabrir".
 */

import { useState } from "react";
import { CalendarCheck, Check, ChevronDown, Clock, Loader2, Pencil, RotateCcw } from "lucide-react";
import { ACTIVITY_ICON, ACTIVITY_LABEL } from "@/lib/activity-icons";
import { describeTaskDue, sortPendingTasks, type TaskDueTone } from "@/lib/deals/task-due";

export type DealTasksCardTask = {
  id: string;
  title: string;
  type: string;
  dueAt: string | Date | null;
  completedAt: string | Date | null;
};

// Urgência só pela cor do ícone e do prazo — sem caixa por tarefa (o cartão
// já é a caixa; caixa dentro de caixa poluía, pedido do usuário 12/2026).
const TONE: Record<TaskDueTone, { icon: string; text: string }> = {
  overdue: { icon: "text-red-500 dark:text-red-400", text: "text-red-600 dark:text-red-400 font-semibold" },
  today: { icon: "text-amber-600 dark:text-amber-400", text: "text-amber-700 dark:text-amber-400 font-semibold" },
  tomorrow: { icon: "text-brand dark:text-brand-hover", text: "text-brand dark:text-brand-hover font-medium" },
  upcoming: { icon: "text-neutral-400 dark:text-neutral-500", text: "text-neutral-500 dark:text-neutral-400" },
  none: { icon: "text-neutral-400 dark:text-neutral-500", text: "text-neutral-500 dark:text-neutral-400" },
};

export function DealTasksCard({
  tasks,
  highlightedTaskId,
  canEdit,
  onToggle,
  onEdit,
}: {
  tasks: DealTasksCardTask[];
  highlightedTaskId?: string | null;
  canEdit: boolean;
  onToggle: (taskId: string, completed: boolean) => Promise<void> | void;
  onEdit: (taskId: string) => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const pending = sortPendingTasks(tasks.filter((t) => !t.completedAt));
  const done = tasks
    .filter((t) => t.completedAt)
    .sort((a, b) => new Date(b.completedAt!).getTime() - new Date(a.completedAt!).getTime());
  const described = pending.map((task) => ({ task, due: describeTaskDue(task.dueAt) }));
  const overdueCount = described.filter((d) => d.due.tone === "overdue").length;

  async function toggle(taskId: string, completed: boolean) {
    setBusyId(taskId);
    try {
      await onToggle(taskId, completed);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="card space-y-3 border border-neutral-200 p-4 text-sm shadow-sm dark:border-neutral-800/80">
      <div className="flex items-center justify-between gap-2 border-b border-neutral-100 pb-2.5 dark:border-neutral-800">
        <div className="flex items-center gap-2">
          <CalendarCheck className="h-4 w-4 text-brand" strokeWidth={2} />
          <h3 className="font-semibold text-neutral-900 dark:text-neutral-100">Tarefas</h3>
        </div>
        <div className="flex items-center gap-1.5">
          {overdueCount > 0 && (
            <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-bold text-red-700 dark:bg-red-950/60 dark:text-red-400">
              {overdueCount} atrasada{overdueCount > 1 ? "s" : ""}
            </span>
          )}
          {pending.length > 0 ? (
            <span className="rounded-full border border-brand/20 bg-brand/10 px-2 py-0.5 text-[11px] font-bold text-brand dark:border-brand/40 dark:bg-brand/25 dark:text-brand-hover">
              {pending.length} pendente{pending.length > 1 ? "s" : ""}
            </span>
          ) : (
            tasks.length > 0 && (
              <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400">
                Tudo feito
              </span>
            )
          )}
        </div>
      </div>

      {pending.length === 0 && (
        <p className="text-xs text-neutral-500 dark:text-neutral-400">
          Nada agendado. Use <span className="font-medium text-neutral-700 dark:text-neutral-300">“Agendar”</span> no formulário de atividade.
        </p>
      )}

      {pending.length > 0 && (
        <ul className="-my-1 divide-y divide-neutral-100 dark:divide-neutral-800">
          {described.map(({ task, due }) => {
            const Icon = ACTIVITY_ICON[task.type] ?? CalendarCheck;
            const tone = TONE[due.tone];
            const busy = busyId === task.id;
            return (
              <li
                key={task.id}
                id={`task-${task.id}`}
                className={`py-3 first:pt-1 last:pb-1 ${
                  highlightedTaskId === task.id ? "animate-highlight-once" : ""
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${tone.icon}`} strokeWidth={2} />
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-sm font-medium leading-snug text-neutral-900 dark:text-neutral-100">
                      {task.title}
                    </p>
                    <p className={`mt-0.5 flex items-center gap-1 text-xs ${tone.text}`}>
                      <Clock className="h-3 w-3 shrink-0" strokeWidth={2.2} />
                      <span>{due.label}</span>
                      <span className="font-normal text-neutral-400 dark:text-neutral-500">
                        · {ACTIVITY_LABEL[task.type] ?? "Tarefa"}
                      </span>
                    </p>
                  </div>
                </div>
                <div className="mt-2 flex items-center gap-1 pl-[1.625rem]">
                  <button
                    type="button"
                    onClick={() => toggle(task.id, true)}
                    disabled={busy}
                    className="-ml-2 inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-50 disabled:opacity-60 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
                  >
                    {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" strokeWidth={2.5} />}
                    Concluir
                  </button>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => onEdit(task.id)}
                      className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                    >
                      <Pencil className="h-3 w-3" strokeWidth={2} />
                      Editar ou remarcar
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {done.length > 0 && (
        <div className="border-t border-neutral-100 pt-2 dark:border-neutral-800">
          <button
            type="button"
            onClick={() => setShowDone((v) => !v)}
            aria-expanded={showDone}
            className="flex w-full items-center justify-between py-1 text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100"
          >
            Concluídas ({done.length})
            <ChevronDown className={`h-3.5 w-3.5 transition-transform ${showDone ? "rotate-180" : ""}`} />
          </button>
          {showDone && (
            <ul className="mt-1 space-y-1">
              {done.map((task) => (
                <li key={task.id} id={`task-${task.id}`} className="group flex items-start gap-2 py-1 text-xs">
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" strokeWidth={2.5} />
                  <span className="min-w-0 flex-1 break-words text-neutral-400 line-through dark:text-neutral-500">{task.title}</span>
                  <button
                    type="button"
                    onClick={() => toggle(task.id, false)}
                    disabled={busyId === task.id}
                    className="inline-flex shrink-0 items-center gap-1 text-neutral-400 transition-colors hover:text-neutral-900 dark:text-neutral-500 dark:hover:text-neutral-100"
                    title="Voltar para pendente"
                  >
                    <RotateCcw className="h-3 w-3" strokeWidth={2} />
                    Reabrir
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
