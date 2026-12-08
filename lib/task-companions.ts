/**
 * Acompanhante de Visita/Videochamada (pedido do usuário, 12/2026): o
 * consultor marca o supervisor da equipe dele, ou outro consultor da mesma
 * equipe, pra ir junto. A tarefa passa a valer pra agenda dos dois (ver
 * lib/team-scope.ts, taskListScopeWhere) e reserva o horário exato (dueAt)
 * pro acompanhante — ninguém mais pode marcar algo pra ele nesse mesmo
 * instante (nem ele próprio).
 */

import { prisma } from "@/lib/prisma";

export type CompanionOption = { id: string; name: string; role: "supervisor" | "teammate" };

const COMPANION_TASK_TYPES = new Set(["VISIT", "VIDEO_CALL"]);

export function allowsCompanion(taskType: string): boolean {
  return COMPANION_TASK_TYPES.has(taskType);
}

/**
 * Quem pode acompanhar as visitas/videochamadas de `ownerId`: o líder
 * (SUPERVISOR) da equipe dele e os outros membros ativos da mesma equipe —
 * ver Team/OrganizationUser.teamId. Sem equipe atribuída, não há ninguém
 * pra convidar (devolve lista vazia, não um erro).
 */
export async function listEligibleCompanions(organizationId: string, ownerId: string): Promise<CompanionOption[]> {
  const membership = await prisma.organizationUser.findFirst({
    where: { organizationId, userId: ownerId },
    select: { teamId: true },
  });
  if (!membership?.teamId) return [];

  const team = await prisma.team.findUnique({
    where: { id: membership.teamId },
    select: {
      leaderId: true,
      members: {
        where: { active: true, userId: { not: ownerId } },
        select: { userId: true, user: { select: { id: true, name: true } } },
      },
    },
  });
  if (!team) return [];

  const options: CompanionOption[] = [];
  const seen = new Set<string>([ownerId]);

  if (team.leaderId && !seen.has(team.leaderId)) {
    const leader = await prisma.user.findUnique({ where: { id: team.leaderId }, select: { id: true, name: true } });
    if (leader) {
      options.push({ id: leader.id, name: leader.name, role: "supervisor" });
      seen.add(leader.id);
    }
  }
  for (const m of team.members) {
    if (seen.has(m.userId)) continue;
    options.push({ id: m.userId, name: m.user.name, role: "teammate" });
    seen.add(m.userId);
  }
  return options;
}

export async function isEligibleCompanion(organizationId: string, ownerId: string, companionId: string): Promise<boolean> {
  if (companionId === ownerId) return false;
  const options = await listEligibleCompanions(organizationId, ownerId);
  return options.some((o) => o.id === companionId);
}

/**
 * Já existe outra tarefa não concluída desta pessoa (como dona OU como
 * acompanhante) exatamente nesse horário? Usado pra travar o acompanhante
 * contra dupla marcação no momento em que ele é convidado.
 */
export async function findScheduleConflict(
  organizationId: string,
  userId: string,
  dueAt: Date,
  excludeTaskId?: string,
) {
  return prisma.task.findFirst({
    where: {
      organizationId,
      dueAt,
      completedAt: null,
      ...(excludeTaskId ? { id: { not: excludeTaskId } } : {}),
      OR: [{ ownerId: userId }, { companionId: userId }],
    },
    select: { id: true, title: true },
  });
}

/**
 * Quem já foi convidado como acompanhante de outra tarefa não concluída
 * nesse exato horário não pode marcar mais nada ali — é a trava pedida:
 * "o supervisor não pode marcar mais nada naquela data". Só olha
 * companionId (continuar dono de várias tarefas no mesmo horário sempre foi
 * permitido e não muda aqui).
 */
export async function findCompanionBlock(
  organizationId: string,
  userId: string,
  dueAt: Date,
  excludeTaskId?: string,
) {
  return prisma.task.findFirst({
    where: {
      organizationId,
      dueAt,
      completedAt: null,
      companionId: userId,
      ...(excludeTaskId ? { id: { not: excludeTaskId } } : {}),
    },
    select: { id: true, title: true },
  });
}
