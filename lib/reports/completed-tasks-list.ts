import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type { DealScope } from "@/lib/team-scope";
import { ownerInScope } from "@/lib/reports/won-deals";

/**
 * "Quais tarefas formam este número" — a lista por trás do card "Tarefas
 * concluídas" do relatório (completedTasksRanking em
 * lib/reports/commercial-data.ts). Mesma regra do card: tarefa do responsável
 * (ownerId) com completedAt dentro do período; qualquer tipo, ou um tipo só.
 * Usada por GET /api/reports/completed-tasks.
 */
export const TASK_LIST_TYPES = ["CALL", "WHATSAPP", "EMAIL", "VIDEO_CALL", "VISIT", "PROPOSAL", "NOTE", "OTHER"] as const;
export type TaskListType = (typeof TASK_LIST_TYPES)[number];

export type CompletedTaskRow = {
  id: string;
  type: TaskListType;
  title: string;
  completedAt: string;
  /** Prazo combinado (ISO) — null = tarefa sem prazo. */
  dueAt: string | null;
  /** O que foi combinado/anotado na tarefa. */
  description: string | null;
  /** Etapa do funil em que o negócio está HOJE. */
  stageName: string | null;
  /** Resultado registrado ao concluir (ligação atendida ou não; encontro: compareceu, não compareceu, remarcado). */
  result: "ANSWERED" | "NOT_ANSWERED" | "ATTENDED" | "NO_SHOW" | "RESCHEDULED" | null;
  contactId: string | null;
  contactName: string | null;
  dealId: string | null;
  dealName: string | null;
};

export type CompletedTasksResult = { items: CompletedTaskRow[]; total: number; truncated: boolean };

const LIST_LIMIT = 1000;

export function isTaskListType(value: string | null): value is TaskListType {
  return !!value && (TASK_LIST_TYPES as readonly string[]).includes(value);
}

function taskResult(
  type: string,
  activity: { callOutcome: "ANSWERED" | "NOT_ANSWERED" | null; meetingOutcome: "ATTENDED" | "NO_SHOW" | "RESCHEDULED" | "PENDING" | null } | null,
): CompletedTaskRow["result"] {
  if (!activity) return null;
  if (type === "CALL") return activity.callOutcome;
  if (type === "VIDEO_CALL" || type === "VISIT") {
    if (activity.meetingOutcome === "NO_SHOW" || activity.meetingOutcome === "RESCHEDULED") return activity.meetingOutcome;
    // null = histórico sem resposta, conta como compareceu (mesma régua do card de encontros).
    return activity.meetingOutcome === "PENDING" ? null : "ATTENDED";
  }
  return null;
}

/** Null quando `ownerId` está fora do escopo de quem pediu (a rota responde 404). */
export async function fetchCompletedTasks(params: {
  organizationId: string;
  scope: DealScope;
  ownerId: string;
  /** Sem tipo = todas (o número grande do card). */
  type?: TaskListType | null;
  from?: Date | null;
  to?: Date | null;
}): Promise<CompletedTasksResult | null> {
  const { organizationId, scope, ownerId, type, from, to } = params;
  if (!ownerInScope(scope, ownerId)) return null;

  const where: Prisma.TaskWhereInput = {
    organizationId,
    ownerId,
    completedAt: { not: null, ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) },
    ...(type ? { type } : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.task.findMany({
      where,
      orderBy: [{ completedAt: "desc" }, { id: "desc" }],
      take: LIST_LIMIT,
      select: {
        id: true,
        type: true,
        title: true,
        completedAt: true,
        dueAt: true,
        description: true,
        activity: { select: { callOutcome: true, meetingOutcome: true } },
        contact: { select: { id: true, name: true } },
        deal: { select: { id: true, name: true, stage: { select: { name: true } }, contact: { select: { id: true, name: true } } } },
      },
    }),
    prisma.task.count({ where }),
  ]);

  const items: CompletedTaskRow[] = rows.map((row) => {
    const contact = row.contact ?? row.deal?.contact ?? null;
    return {
      id: row.id,
      type: row.type as TaskListType,
      title: row.title,
      completedAt: row.completedAt!.toISOString(),
      dueAt: row.dueAt?.toISOString() ?? null,
      description: row.description?.trim() || null,
      stageName: row.deal?.stage.name ?? null,
      result: taskResult(row.type, row.activity),
      contactId: contact?.id ?? null,
      contactName: contact?.name ?? null,
      dealId: row.deal?.id ?? null,
      dealName: row.deal?.name ?? null,
    };
  });

  return { items, total, truncated: total > items.length };
}
