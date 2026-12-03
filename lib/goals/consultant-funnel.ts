import { prisma } from "@/lib/prisma";
import { getDealScope } from "@/lib/team-scope";
import { brazilStartOfMonth, getBrazilParts, businessDaysInMonth } from "@/lib/timezone";
import { computeExpectationFunnel, type ExpectationFunnel } from "@/lib/goals/funnel-calc";
import type { ConsultantFunnelEntry, RealFunnelCounts } from "@/lib/goals/funnel-aggregate";

// Tipos e soma vivem em funnel-aggregate.ts (seguro para o navegador); este
// arquivo importa o Prisma, então componente "use client" importa de lá.
export {
  aggregateFunnelEntries,
  type ConsultantFunnelEntry,
  type FunnelAggregate,
  type FunnelTotals,
  type RealFunnelCounts,
} from "@/lib/goals/funnel-aggregate";

/**
 * Consultores E líderes (role MEMBER ou SUPERVISOR) que quem pede PODE
 * definir/ver a meta — usa o mesmo escopo de "quem gerencia quem" já pronto
 * em getDealScope (Supervisor = time dele via Team.leaderId; Gerente =
 * times dele + sem-time; Dono = todo mundo). O Líder (Supervisor) passa a
 * ter meta própria também — pedido explícito do usuário: ele continua
 * vendendo, só que além de liderar — mas Gerente/Dono continuam de fora
 * (nunca entram no escopo deles mesmos como "consultor gerenciado" aqui,
 * só como ATOR que gerencia outros; MonthlyGoal, separado, já cobre meta
 * de organização inteira pra quem quiser).
 */
export async function getManagedConsultants(
  organizationId: string,
  actorUserId: string,
  actorRole: string | undefined,
): Promise<{ id: string; name: string }[]> {
  const scope = await getDealScope(organizationId, actorUserId, actorRole);
  const members = await prisma.organizationUser.findMany({
    where: {
      organizationId,
      role: { in: ["MEMBER", "SUPERVISOR"] },
      active: true,
      ...(scope.type === "owners" ? { userId: { in: scope.ownerIds } } : {}),
    },
    include: { user: { select: { id: true, name: true } } },
    orderBy: { user: { name: "asc" } },
  });
  return members.map((m) => ({ id: m.user.id, name: m.user.name }));
}

/** Confere se `consultantUserId` está dentro do escopo de quem pede — usado antes de qualquer escrita (nunca confia só na tela). */
export async function isConsultantInScope(
  organizationId: string,
  actorUserId: string,
  actorRole: string | undefined,
  consultantUserId: string,
): Promise<boolean> {
  const consultants = await getManagedConsultants(organizationId, actorUserId, actorRole);
  return consultants.some((c) => c.id === consultantUserId);
}

/**
 * Ticket médio HISTÓRICO do consultor (média de `value` de todas as vendas
 * GANHAS dele, desde sempre, sem filtro de mês) — vira só uma SUGESTÃO na
 * tela pra quem define a meta (o Supervisor decide se usa ou não; nunca
 * grava nada sozinho). `null` quando o consultor nunca teve venda com valor
 * preenchido (nada pra sugerir ainda).
 */
export async function getOverallAverageTicket(organizationId: string, consultantUserId: string): Promise<number | null> {
  const result = await prisma.deal.aggregate({
    where: { organizationId, ownerId: consultantUserId, status: "WON", value: { not: null } },
    _avg: { value: true },
  });
  const avg = result._avg.value;
  return avg == null ? null : Number(avg);
}

/**
 * Funil REAL de um consultor — vendas/visitas/ligações são acumulados do mês
 * civil corrente; negócios quentes é uma FOTOGRAFIA de agora (quantos
 * negócios abertos em etapa marcada countsAsHotDeal ele tem neste instante,
 * não um total do mês — ver comentário em PipelineStage.countsAsHotDeal).
 *
 * "Visita produtiva" conta VISIT e VIDEO_CALL com meetingOutcome ATTENDED
 * (as duas são uma reunião de verdade acontecendo com o cliente). "Ligação
 * atendida" conta CALL com callOutcome ANSWERED — nunca null (ver
 * Activity.callOutcome no schema pro porquê de null nunca contar aqui).
 */
export async function getRealFunnelCounts(organizationId: string, consultantUserId: string): Promise<RealFunnelCounts> {
  const monthStart = brazilStartOfMonth();

  const [sales, hotDeals, visits, calls] = await Promise.all([
    prisma.deal.count({
      where: { organizationId, ownerId: consultantUserId, status: "WON", closedAt: { gte: monthStart } },
    }),
    prisma.deal.count({
      where: { organizationId, ownerId: consultantUserId, status: "OPEN", stage: { countsAsHotDeal: true } },
    }),
    prisma.activity.count({
      where: {
        organizationId,
        userId: consultantUserId,
        type: { in: ["VISIT", "VIDEO_CALL"] },
        meetingOutcome: "ATTENDED",
        createdAt: { gte: monthStart },
      },
    }),
    prisma.activity.count({
      where: {
        organizationId,
        userId: consultantUserId,
        type: "CALL",
        callOutcome: "ANSWERED",
        createdAt: { gte: monthStart },
      },
    }),
  ]);

  return { sales, hotDeals, visits, calls };
}

function effectiveBusinessDays(calendarDays: number, override: number | null | undefined): number {
  return override ?? calendarDays;
}

/** Monta a listagem completa (meta + funil de expectativa + funil real) pra todos os consultores no escopo de quem pede — usado pela aba de Relatórios. */
export async function listConsultantFunnels(
  organizationId: string,
  actorUserId: string,
  actorRole: string | undefined,
): Promise<ConsultantFunnelEntry[]> {
  const consultants = await getManagedConsultants(organizationId, actorUserId, actorRole);
  if (consultants.length === 0) return [];

  const { year, month } = getBrazilParts(new Date());
  const calendarBusinessDays = businessDaysInMonth(year, month + 1);

  const goals = await prisma.consultantFunnelGoal.findMany({
    where: { organizationId, userId: { in: consultants.map((c) => c.id) }, year, month: month + 1 },
  });
  const goalByUserId = new Map(goals.map((g) => [g.userId, g]));

  return Promise.all(
    consultants.map(async (consultant) => {
      const goal = goalByUserId.get(consultant.id) ?? null;
      const [real, overallAverageTicket] = await Promise.all([
        getRealFunnelCounts(organizationId, consultant.id),
        getOverallAverageTicket(organizationId, consultant.id),
      ]);
      const businessDays = effectiveBusinessDays(calendarBusinessDays, goal?.businessDaysOverride);
      const expectation = goal
        ? computeExpectationFunnel(Number(goal.targetValue), Number(goal.averageTicket), businessDays)
        : null;
      return {
        consultant,
        goal: goal ? { targetValue: Number(goal.targetValue), averageTicket: Number(goal.averageTicket) } : null,
        expectation,
        real,
        businessDays,
        calendarBusinessDays,
        businessDaysOverride: goal?.businessDaysOverride ?? null,
        overallAverageTicket,
      };
    }),
  );
}

/** Mesma meta+funil, mas só do próprio consultor — usado pelo widget do Início. */
export async function getOwnConsultantFunnel(
  organizationId: string,
  userId: string,
): Promise<{
  goal: { targetValue: number; averageTicket: number } | null;
  expectation: ExpectationFunnel | null;
  real: RealFunnelCounts;
  businessDays: number;
  calendarBusinessDays: number;
  businessDaysOverride: number | null;
  overallAverageTicket: number | null;
}> {
  const { year, month } = getBrazilParts(new Date());
  const calendarBusinessDays = businessDaysInMonth(year, month + 1);

  const [goal, real, overallAverageTicket] = await Promise.all([
    prisma.consultantFunnelGoal.findUnique({
      where: { organizationId_userId_year_month: { organizationId, userId, year, month: month + 1 } },
    }),
    getRealFunnelCounts(organizationId, userId),
    getOverallAverageTicket(organizationId, userId),
  ]);

  const businessDays = effectiveBusinessDays(calendarBusinessDays, goal?.businessDaysOverride);
  const expectation = goal ? computeExpectationFunnel(Number(goal.targetValue), Number(goal.averageTicket), businessDays) : null;
  return {
    goal: goal ? { targetValue: Number(goal.targetValue), averageTicket: Number(goal.averageTicket) } : null,
    expectation,
    real,
    businessDays,
    calendarBusinessDays,
    businessDaysOverride: goal?.businessDaysOverride ?? null,
    overallAverageTicket,
  };
}

/**
 * Upsert em lote (um ou vários consultores de uma vez) — quem chama já
 * confere isConsultantInScope pra CADA userId antes. `businessDaysOverride`
 * é opcional: `undefined` não mexe no valor atual (ex.: aplicar em lote só
 * valor+ticket, sem tocar no ajuste de dias úteis de ninguém); `null` limpa
 * o ajuste (volta a usar o calendário); um número fixa o ajuste.
 */
export async function setConsultantFunnelGoals(
  organizationId: string,
  updatedById: string,
  userIds: string[],
  targetValue: number,
  averageTicket: number,
  businessDaysOverride?: number | null,
): Promise<void> {
  const { year, month } = getBrazilParts(new Date());
  await prisma.$transaction(
    userIds.map((userId) =>
      prisma.consultantFunnelGoal.upsert({
        where: { organizationId_userId_year_month: { organizationId, userId, year, month: month + 1 } },
        create: {
          organizationId,
          userId,
          year,
          month: month + 1,
          targetValue,
          averageTicket,
          updatedById,
          businessDaysOverride: businessDaysOverride ?? null,
        },
        update: {
          targetValue,
          averageTicket,
          updatedById,
          ...(businessDaysOverride !== undefined ? { businessDaysOverride } : {}),
        },
      }),
    ),
  );
}

/**
 * Limpa a meta do mês corrente de um ou vários consultores de uma vez —
 * pedido explícito do usuário: às vezes o Supervisor quer "deixar limpo,
 * sem meta nenhuma" em vez de digitar outro valor (ex.: consultor saiu de
 * férias). `deleteMany` é idempotente (não dar erro se já não existia meta
 * nenhuma — "limpar o que já está limpo" nunca deveria falhar). Mesma regra
 * de sempre: quem chama já confere isConsultantInScope pra CADA userId antes.
 */
export async function clearConsultantFunnelGoals(organizationId: string, userIds: string[]): Promise<void> {
  const { year, month } = getBrazilParts(new Date());
  await prisma.consultantFunnelGoal.deleteMany({
    where: { organizationId, userId: { in: userIds }, year, month: month + 1 },
  });
}
