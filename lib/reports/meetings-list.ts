import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type { DealScope } from "@/lib/team-scope";
import { ownerInScope } from "@/lib/reports/won-deals";

/**
 * "Quais encontros formam este número" — a lista por trás de cada contagem do
 * card "Videochamadas e visitas" do relatório (ver meetingsRanking em
 * lib/reports/commercial-data.ts). Usada por GET /api/reports/meetings.
 *
 * A regra de período e de resultado é a MESMA do card (copiada de lá de
 * propósito, não reinterpretada): a data que vale é a do encontro (dueAt da
 * tarefa; sem tarefa, o createdAt do registro), PENDING sem tarefa fica fora, e
 * "compareceu" inclui o histórico sem resultado (meetingOutcome null). Assim a
 * lista de cada número sempre soma o número em que a pessoa clicou.
 */
export const MEETING_LIST_KINDS = ["VISIT", "VIDEO_CALL", "SCHEDULED", "NO_SHOW", "RESCHEDULED"] as const;
export type MeetingListKind = (typeof MEETING_LIST_KINDS)[number];

export type MeetingRow = {
  id: string;
  type: "VIDEO_CALL" | "VISIT";
  /** null = histórico antigo, sem resposta (conta como compareceu). */
  outcome: "ATTENDED" | "NO_SHOW" | "RESCHEDULED" | "PENDING";
  /** Dia do encontro (ISO). */
  at: string;
  title: string | null;
  contactId: string | null;
  contactName: string | null;
  dealId: string | null;
  dealName: string | null;
};

export type MeetingsListResult = { items: MeetingRow[]; total: number; truncated: boolean };

/** Teto da lista (um consultor muito ativo em "Tudo" pode passar de mil). */
const LIST_LIMIT = 1000;

export function isMeetingListKind(value: string | null): value is MeetingListKind {
  return !!value && (MEETING_LIST_KINDS as readonly string[]).includes(value);
}

const NOT_PENDING = [{ meetingOutcome: null }, { meetingOutcome: { not: "PENDING" as const } }];

function kindWhere(kind: MeetingListKind): Prisma.ActivityWhereInput {
  switch (kind) {
    case "VISIT":
    case "VIDEO_CALL":
      return {
        type: kind,
        OR: [{ meetingOutcome: null }, { meetingOutcome: { notIn: ["NO_SHOW", "RESCHEDULED", "PENDING"] } }],
      };
    case "NO_SHOW":
      return { type: { in: ["VIDEO_CALL", "VISIT"] }, meetingOutcome: "NO_SHOW" };
    case "RESCHEDULED":
      return { type: { in: ["VIDEO_CALL", "VISIT"] }, meetingOutcome: "RESCHEDULED" };
    case "SCHEDULED":
      return { type: { in: ["VIDEO_CALL", "VISIT"] } };
  }
}

/** Null quando `ownerId` está fora do escopo de quem pediu (a rota responde 404). */
export async function fetchMeetings(params: {
  organizationId: string;
  scope: DealScope;
  ownerId: string;
  kind: MeetingListKind;
  from?: Date | null;
  to?: Date | null;
}): Promise<MeetingsListResult | null> {
  const { organizationId, scope, ownerId, kind, from, to } = params;
  if (!ownerInScope(scope, ownerId)) return null;

  const range = { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) };
  const createdAtRange = from || to ? { createdAt: range } : {};
  const periodWhere: Prisma.ActivityWhereInput =
    from || to
      ? {
          OR: [
            { task: { is: { dueAt: range } } },
            { task: { is: { dueAt: null } }, ...createdAtRange },
            { task: { is: null }, ...createdAtRange, OR: NOT_PENDING },
          ],
        }
      : { OR: [{ task: { isNot: null } }, ...NOT_PENDING] };

  const where: Prisma.ActivityWhereInput = {
    organizationId,
    userId: ownerId,
    AND: [{ type: { in: ["VIDEO_CALL", "VISIT"] } }, periodWhere, kindWhere(kind)],
  };

  const [rows, total] = await Promise.all([
    prisma.activity.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: LIST_LIMIT,
      select: {
        id: true,
        type: true,
        meetingOutcome: true,
        createdAt: true,
        task: { select: { title: true, dueAt: true } },
        contact: { select: { id: true, name: true } },
        deal: { select: { id: true, name: true, contact: { select: { id: true, name: true } } } },
      },
    }),
    prisma.activity.count({ where }),
  ]);

  const items: MeetingRow[] = rows
    .map((row) => {
      const contact = row.contact ?? row.deal?.contact ?? null;
      return {
        id: row.id,
        type: row.type as "VIDEO_CALL" | "VISIT",
        outcome: (row.meetingOutcome ?? "ATTENDED") as MeetingRow["outcome"],
        at: (row.task?.dueAt ?? row.createdAt).toISOString(),
        title: row.task?.title ?? null,
        contactId: contact?.id ?? null,
        contactName: contact?.name ?? null,
        dealId: row.deal?.id ?? null,
        dealName: row.deal?.name ?? null,
      };
    })
    // Mais recente primeiro pela data do ENCONTRO (não pela de criação do registro).
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  return { items, total, truncated: total > items.length };
}
