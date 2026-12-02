import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { USER_PUBLIC_SELECT } from "@/lib/user-public";
import { requireRole } from "@/lib/require-role";
import { dealScopeWhere } from "@/lib/deals/split";
import { getSharedScope } from "@/lib/share-groups";
import { runWithTenant } from "@/lib/tenant-context";
import { readJsonObjectOrError } from "@/lib/read-body";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const access = await requireRole(["OWNER", "MANAGER", "SUPERVISOR", "MEMBER"]);
  if (!access.ok) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  return runWithTenant(access.organizationId, async () => {
    const scope = await getSharedScope(access.organizationId, access.userId, access.role, "shareDeals");
    const deal = await prisma.deal.findFirst({
      where: { id, organizationId: access.organizationId, ...dealScopeWhere(scope) },
    });
    if (!deal) return NextResponse.json({ error: "Não encontrado" }, { status: 404 });

    const activities = await prisma.activity.findMany({
      where: { dealId: id },
      orderBy: { createdAt: "desc" },
      // Mesmo limite usado na carga inicial do detalhe do negocio.
      take: 200,
      include: { user: { select: USER_PUBLIC_SELECT } },
    });

    return NextResponse.json(activities);
  });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await readJsonObjectOrError(req);
  if (body instanceof NextResponse) return body;
  const { type, activityBody, meetingOutcome, callOutcome } = body as {
    type?: string;
    activityBody?: string;
    meetingOutcome?: string;
    callOutcome?: string;
  };

  const access = await requireRole(["OWNER", "MANAGER", "SUPERVISOR", "MEMBER"]);
  if (!access.ok) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  const { organizationId, userId } = access;

  // PROPOSAL fora da lista de propósito — proposta agora é o módulo
  // estruturado (POST /api/deals/[id]/proposals); aceitar a nota livre aqui
  // reabriria o segundo lugar de registrar a mesma coisa (ver
  // lib/activity-icons.tsx). Linhas antigas de tipo PROPOSAL seguem lidas
  // normalmente, só não se cria mais nenhuma.
  if (type === "PROPOSAL") {
    return NextResponse.json({ error: "Propostas agora são criadas no cartão “Propostas” do negócio" }, { status: 400 });
  }
  const validTypes = ["NOTE", "EMAIL", "CALL", "WHATSAPP", "VIDEO_CALL", "VISIT"];
  if (!type || !validTypes.includes(type)) {
    return NextResponse.json({ error: "type inválido" }, { status: 400 });
  }

  // Só cabe pergunta de "o que aconteceu" pra Videochamada/Visita — outro tipo
  // de atividade (nota, ligação, e-mail...) não tem um "resultado" desse
  // jeito, ver ActivityMeetingOutcome no schema. PENDING é o caso normal
  // quando esta Activity vai ganhar uma Task ligada (deal-detail.tsx manda
  // isso e resolve o resultado de verdade só na conclusão da Task); ATTENDED/
  // NO_SHOW/RESCHEDULED direto só quando NÃO há Task nenhuma sendo criada
  // (registro retroativo de algo que já aconteceu — não tem "conclusão"
  // futura pra perguntar depois, então pergunta aqui mesmo).
  const validOutcomes = ["ATTENDED", "NO_SHOW", "RESCHEDULED", "PENDING"];
  if (meetingOutcome !== undefined && !validOutcomes.includes(meetingOutcome)) {
    return NextResponse.json({ error: "meetingOutcome inválido" }, { status: 400 });
  }
  if (meetingOutcome !== undefined && type !== "VIDEO_CALL" && type !== "VISIT") {
    return NextResponse.json({ error: "meetingOutcome só se aplica a Videochamada/Visita" }, { status: 400 });
  }
  // Videochamada/Visita sempre precisa de uma resposta (PENDING conta como
  // resposta válida aqui) — fecha a brecha de registrar sem nenhum
  // resultado, nem futuro nem imediato.
  if (meetingOutcome === undefined && (type === "VIDEO_CALL" || type === "VISIT")) {
    return NextResponse.json({ error: "meetingOutcome é obrigatório para Videochamada/Visita" }, { status: 400 });
  }

  // callOutcome é o equivalente de meetingOutcome pra Ligação, mas com um
  // detalhe diferente de propósito: aqui NÃO existe "PENDING" (ver enum
  // CallOutcome no schema) — quando a ligação ainda vai acontecer (dueDate
  // futuro, Task sendo criada logo depois por deal-detail.tsx), o campo
  // simplesmente não é enviado e fica null até a conclusão da Task. Por
  // isso, diferente de meetingOutcome, callOutcome nunca é "obrigatório"
  // aqui no servidor — quem garante que uma ligação já acontecida não fica
  // sem resposta é a tela (botão desabilitado até escolher).
  const validCallOutcomes = ["ANSWERED", "NOT_ANSWERED"];
  if (callOutcome !== undefined && !validCallOutcomes.includes(callOutcome)) {
    return NextResponse.json({ error: "callOutcome inválido" }, { status: 400 });
  }
  if (callOutcome !== undefined && type !== "CALL") {
    return NextResponse.json({ error: "callOutcome só se aplica a Ligação" }, { status: 400 });
  }

  return runWithTenant(organizationId, async () => {
    // Colaborativo: quem compartilha o negócio via grupo também pode
    // registrar atividade nele como coautor (ver lib/share-groups.ts).
    const scope = await getSharedScope(organizationId, userId, access.role, "shareDeals");
    const deal = await prisma.deal.findFirst({ where: { id, organizationId, ...dealScopeWhere(scope) } });
    if (!deal) return NextResponse.json({ error: "Não encontrado" }, { status: 404 });

    const activity = await prisma.activity.create({
      data: {
        organizationId,
        dealId: id,
        contactId: deal.contactId,
        userId,
        type: type as
          | "NOTE"
          | "EMAIL"
          | "CALL"
          | "WHATSAPP"
          | "PROPOSAL"
          | "VIDEO_CALL"
          | "VISIT",
        body: activityBody,
        meetingOutcome: meetingOutcome as "ATTENDED" | "NO_SHOW" | "RESCHEDULED" | "PENDING" | undefined,
        callOutcome: callOutcome as "ANSWERED" | "NOT_ANSWERED" | undefined,
      },
      include: { user: { select: USER_PUBLIC_SELECT } },
    });

    return NextResponse.json(activity, { status: 201 });
  });
}
