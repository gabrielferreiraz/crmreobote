import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { USER_PUBLIC_SELECT } from "@/lib/user-public";
import { requireRole } from "@/lib/require-role";
import { getDealScope, scopeWhere } from "@/lib/team-scope";
import { validateTaskLinks } from "@/lib/task-link-guard";
import { runWithTenant } from "@/lib/tenant-context";
import { recordUserChange } from "@/lib/user-activity";
import { hasCalendarWriteScope } from "@/lib/google-calendar-oauth";
import { parseBrazilDateTime } from "@/lib/timezone";
import type { $Enums } from "@/app/generated/prisma/client";
import { enqueueWebhookEvent, buildTaskWebhookPayload } from "@/lib/webhooks/enqueue";
import { readJsonObjectOrError } from "@/lib/read-body";

export const dynamic = "force-dynamic";

const MAX_TASKS_LIST = 500;

const VALID_TYPES: $Enums.TaskType[] = [
  "CALL",
  "WHATSAPP",
  "EMAIL",
  "VIDEO_CALL",
  "VISIT",
  "PROPOSAL",
  "NOTE",
  "OTHER",
];

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const status = searchParams.get("status");
  const queryScope = searchParams.get("scope") ?? "mine";

  const access = await requireRole(["OWNER", "MANAGER", "SUPERVISOR", "MEMBER"]);
  if (!access.ok) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  return runWithTenant(access.organizationId, async () => {
    // scopeWhere já restringe MEMBER/SUPERVISOR/MANAGER ao que o cargo
    // permite — o parâmetro scope=all do cliente só amplia dentro desse
    // limite (nunca além dele); scope=mine sempre estreita mais, mesmo pra
    // quem tem acesso a tudo (OWNER).
    const dealScope = await getDealScope(access.organizationId, access.userId, access.role);
    const tasks = await prisma.task.findMany({
      where: {
        organizationId: access.organizationId,
        ...scopeWhere(dealScope),
        ...(queryScope === "mine" ? { ownerId: access.userId } : {}),
        ...(status === "pending" ? { completedAt: null } : {}),
        ...(status === "done" ? { completedAt: { not: null } } : {}),
      },
      orderBy: [{ dueAt: "asc" }, { createdAt: "desc" }],
      // Nenhuma tela lista por aqui (a Agenda lê direto no servidor). Sem teto,
      // "scope=all&status=done" do dono devolvia o histórico inteiro de tarefas
      // com negócio e cliente completos de cada uma.
      take: MAX_TASKS_LIST,
      include: { deal: true, contact: true, owner: { select: USER_PUBLIC_SELECT } },
    });

    return NextResponse.json(tasks);
  });
}

export async function POST(req: Request) {
  const body = await readJsonObjectOrError(req);
  if (body instanceof NextResponse) return body;
  const { type, title, description, dueAt, dealId, contactId, ownerId, activityId } = body as {
    type?: string;
    title?: string;
    description?: string;
    dueAt?: string;
    dealId?: string;
    contactId?: string;
    ownerId?: string;
    // Activity VIDEO_CALL/VISIT já criada por quem chamou (ver deal-detail.tsx,
    // que cria a Activity primeiro e passa o id aqui) — liga a Task a ela
    // pra saber qual atualizar quando a Task concluir. Se não vier e o type
    // for VIDEO_CALL/VISIT, uma Activity companheira é criada aqui mesmo (ver
    // abaixo) — cobre quem cria a Task sem passar por esse fluxo (Agenda).
    activityId?: string;
  };

  const access = await requireRole(["OWNER", "MANAGER", "SUPERVISOR", "MEMBER"]);
  if (!access.ok) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const { organizationId, userId } = access;

  if (!title || !type || !VALID_TYPES.includes(type as $Enums.TaskType)) {
    return NextResponse.json({ error: "title e type são obrigatórios" }, { status: 400 });
  }
  const taskType = type as $Enums.TaskType;

  return runWithTenant(organizationId, async () => {
    // Negócio/contato/responsável/atividade dentro do escopo de quem pede —
    // ver lib/task-link-guard.ts (antes só conferia "mesma organização").
    const links = await validateTaskLinks({ organizationId, userId, role: access.role, dealId, contactId, ownerId, activityId });
    if (!links.ok) return NextResponse.json({ error: links.error }, { status: 400 });

    // Vínculo Task↔Activity pro resultado de Videochamada/Visita ser perguntado
    // na conclusão da Task, não na criação (ver ActivityMeetingOutcome no
    // schema). Duas origens possíveis:
    let linkedActivityId: string | undefined;
    if (activityId) {
      // deal-detail.tsx já criou a Activity (com o corpo/nota digitado) e
      // manda o id aqui — validateTaskLinks já conferiu que é do mesmo
      // negócio ou de quem pede.
      linkedActivityId = activityId;
    } else if (taskType === "VIDEO_CALL" || taskType === "VISIT") {
      // Ninguém criou uma Activity antes (caso da Agenda solta, "Nova
      // atividade" — só manda Task) — cria a companheira aqui mesmo, em
      // PENDING, pra esta Videochamada/Visita também aparecer na timeline do
      // negócio e contar nos relatórios assim que tiver um resultado.
      const activity = await prisma.activity.create({
        data: {
          organizationId,
          dealId,
          contactId,
          userId: ownerId ?? userId,
          type: taskType,
          body: title,
          meetingOutcome: "PENDING",
        },
      });
      linkedActivityId = activity.id;
    } else if (taskType === "CALL") {
      // Mesma ideia da Videochamada/Visita acima, mas sem meetingOutcome —
      // Ligação usa callOutcome (ver enum CallOutcome no schema), que fica
      // null até a conclusão da Task (não existe "PENDING" nesse enum; null
      // já cobre isso).
      const activity = await prisma.activity.create({
        data: {
          organizationId,
          dealId,
          contactId,
          userId: ownerId ?? userId,
          type: taskType,
          body: title,
        },
      });
      linkedActivityId = activity.id;
    }

    const task = await prisma.task.create({
      data: {
        organizationId,
        type: taskType,
        title,
        description,
        dueAt: dueAt ? parseBrazilDateTime(dueAt) : undefined,
        dealId,
        contactId,
        ownerId: ownerId ?? userId,
        activityId: linkedActivityId,
      },
      include: { deal: true, contact: true, owner: { select: USER_PUBLIC_SELECT } },
    });

    recordUserChange(organizationId, userId).catch((err) =>
      console.error("[user-activity] falha ao registrar alteração", err),
    );

    enqueueWebhookEvent(organizationId, "task.created", buildTaskWebhookPayload(task)).catch((err) =>
      console.error("[webhooks] falha ao enfileirar task.created", err),
    );

    // Só consultada pra Videochamada — é o único tipo que usa isso (ver
    // MeetingInviteDialog), poupa a consulta à toa nos outros 7 tipos.
    // Calculado aqui (não num round-trip à parte do cliente) porque
    // MeetingInviteDialog já abre imediatamente após esta resposta.
    let ownerGoogleCalendarWriteConnected = false;
    if (taskType === "VIDEO_CALL") {
      const connection = await prisma.googleCalendarConnection.findUnique({ where: { userId: task.ownerId } });
      ownerGoogleCalendarWriteConnected = !!connection && hasCalendarWriteScope(connection.scope);
    }

    return NextResponse.json({ ...task, ownerGoogleCalendarWriteConnected }, { status: 201 });
  });
}
