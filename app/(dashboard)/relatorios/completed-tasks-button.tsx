"use client";

import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { SidePanel } from "@/components/side-panel";
import { DayGroupedList, DetailHeader, DetailSkeleton, type DetailRow } from "./report-detail-list";
import type { CompletedTaskRow, CompletedTasksResult, TaskListType } from "@/lib/reports/completed-tasks-list";

const TYPE_LABEL: Record<TaskListType, string> = {
  CALL: "Ligação",
  WHATSAPP: "WhatsApp",
  EMAIL: "E-mail",
  VIDEO_CALL: "Videochamada",
  VISIT: "Visita",
  PROPOSAL: "Proposta",
  NOTE: "Nota",
  OTHER: "Outro",
};

const RESULT_LABEL: Record<NonNullable<CompletedTaskRow["result"]>, { text: string; tone: "good" | "bad" | "warn" }> = {
  ANSWERED: { text: "Atendeu", tone: "good" },
  NOT_ANSWERED: { text: "Não atendeu", tone: "bad" },
  ATTENDED: { text: "Compareceu", tone: "good" },
  NO_SHOW: { text: "Não compareceu", tone: "bad" },
  RESCHEDULED: { text: "Remarcado", tone: "warn" },
};

const TZ = "America/Campo_Grande";
const dayOf = (iso: string) => new Date(iso).toLocaleDateString("sv-SE", { timeZone: TZ });

/** Prazo da tarefa vs. dia em que foi concluída (dia civil de MS). Sem prazo, nada a dizer. */
function punctuality(dueAt: string | null, completedAt: string): { text: string; tone?: "good" | "warn" } | null {
  if (!dueAt) return null;
  const due = dayOf(dueAt);
  const done = dayOf(completedAt);
  const dueLabel = new Date(`${due}T12:00:00-04:00`).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", timeZone: TZ });
  if (done <= due) return { text: `Prazo ${dueLabel} · no prazo`, tone: "good" };
  const days = Math.round((new Date(`${done}T12:00:00-04:00`).getTime() - new Date(`${due}T12:00:00-04:00`).getTime()) / 86_400_000);
  return { text: `Prazo ${dueLabel} · ${days} ${days === 1 ? "dia" : "dias"} de atraso`, tone: "warn" };
}

type Common = {
  /** Sem tipo = todas as tarefas concluídas da pessoa. */
  type: TaskListType | null;
  ownerId: string;
  ownerName: string;
  photoUrl: string | null;
  fromIso: string | null;
  toIso: string | null;
  periodLabel: string;
};

/**
 * Número do detalhamento (por tipo) ou botão "Ver tarefas" (total) do card
 * "Tarefas concluídas": abre a lista que forma aquela contagem, no período do
 * relatório. Só carrega ao abrir.
 */
export function CompletedTasksButton({ count, ...panel }: Common & { count?: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {count !== undefined ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          title="Ver a lista"
          className="group/link inline-flex items-center gap-1 rounded-md text-xl font-semibold tabular-nums text-brand underline decoration-brand/30 underline-offset-4 transition-colors hover:decoration-brand"
        >
          {count.toLocaleString("pt-BR")}
          <ChevronRight className="h-4 w-4 transition-transform group-hover/link:translate-x-0.5" strokeWidth={2.25} />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-1 text-xs font-medium text-brand transition-colors hover:bg-brand/10"
        >
          Ver tarefas
          <ChevronRight className="h-3.5 w-3.5" strokeWidth={2.25} />
        </button>
      )}
      {open && <TasksPanel {...panel} onClose={() => setOpen(false)} />}
    </>
  );
}

function TasksPanel({ type, ownerId, ownerName, photoUrl, fromIso, toIso, periodLabel, onClose }: Common & { onClose: () => void }) {
  const [data, setData] = useState<CompletedTasksResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ ownerId });
    if (type) params.set("type", type);
    if (fromIso) params.set("from", fromIso);
    if (toIso) params.set("to", toIso);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setError(null);
    fetch(`/api/reports/completed-tasks?${params.toString()}`, { signal: controller.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error ?? `Erro ${res.status}`);
        setData(body as CompletedTasksResult);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Não deu pra carregar a lista.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [ownerId, type, fromIso, toIso, attempt]);

  const rows: DetailRow[] = (data?.items ?? []).map((task) => {
    const result = task.result ? RESULT_LABEL[task.result] : null;
    const punctual = punctuality(task.dueAt, task.completedAt);
    return {
      id: task.id,
      at: task.completedAt,
      title: task.contactName ?? task.dealName ?? task.title,
      // Na lista de um tipo só, o tipo já está no título do painel.
      subtitle: [type ? null : TYPE_LABEL[task.type], task.title].filter(Boolean).join(" · "),
      note: task.description,
      facts: [
        ...(task.stageName ? [{ text: `Etapa: ${task.stageName}` }] : []),
        ...(punctual ? [punctual] : []),
      ],
      meta: result?.text ?? null,
      tone: result?.tone ?? "default",
      href: task.dealId ? `/negocios/${task.dealId}` : task.contactId ? `/clientes/${task.contactId}` : null,
    };
  });

  return (
    <SidePanel onClose={onClose} title={type ? `Tarefas concluídas · ${TYPE_LABEL[type]}` : "Tarefas concluídas"} maxWidth="max-w-xl">
      <DetailHeader
        name={ownerName}
        photoUrl={photoUrl}
        periodLabel={periodLabel}
        countText={data ? `${data.total.toLocaleString("pt-BR")} ${data.total === 1 ? "tarefa" : "tarefas"}` : null}
      />

      <div className="mt-5 flex-1">
        {loading ? (
          <DetailSkeleton />
        ) : error ? (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-400">
            {error}{" "}
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="font-medium underline">
              Tentar de novo
            </button>
          </div>
        ) : rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-neutral-400 dark:text-neutral-500">Nenhuma tarefa concluída neste período.</p>
        ) : (
          <>
            <DayGroupedList rows={rows} />
            {data?.truncated && (
              <p className="mt-4 text-xs text-neutral-500 dark:text-neutral-400">
                Mostrando as {data.items.length.toLocaleString("pt-BR")} mais recentes de {data.total.toLocaleString("pt-BR")}. Escolha um período menor para ver todas.
              </p>
            )}
          </>
        )}
      </div>
    </SidePanel>
  );
}
