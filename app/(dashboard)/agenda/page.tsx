import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { taskListScopeWhere } from "@/lib/team-scope";
import { dealScopeWhere } from "@/lib/deals/split";
import { getSharedScope } from "@/lib/share-groups";
import { resolveAvatarUrlMap } from "@/lib/r2";
import { runWithTenant } from "@/lib/tenant-context";
import { resolveConnectedInstance } from "@/lib/whatsapp/send";
import { AgendaClient } from "./agenda-client";

export default async function AgendaPage({
  searchParams,
}: {
  searchParams: Promise<{ novo?: string; google?: string }>;
}) {
  const session = await auth();
  const organizationId = session!.user.organizationId!;
  const userId = session!.user.id;
  const { novo, google } = await searchParams;

  return runWithTenant(organizationId, async () => {
    // getSharedScope = getDealScope (visão normal) + quem compartilha
    // agenda com este usuário via grupo (ver lib/share-groups.ts) — nunca
    // afeta Relatórios.
    const scope = await getSharedScope(organizationId, userId, session!.user.role, "shareAgenda");

    // Tarefa concluída nunca mais some sozinha (fica pra sempre no banco) —
    // sem uma janela, a Agenda de uma organização antiga carregaria anos de
    // "Concluídas" em toda visita. Pendente/atrasada continua sem limite de
    // data (é o trabalho ativo de verdade, sempre precisa aparecer inteiro);
    // só a concluída ganha uma janela recente + o teto duro de segurança.
    const COMPLETED_TASKS_WINDOW_DAYS = 30;
    // Era 2000 — subido pra 5000 (visão de time/gerente com muitos
    // consultores tem mais chance de passar do teto que a de um consultor
    // só). Mesmo assim é um `take` fixo, não paginação de verdade — se
    // algum dia bater 5000 de novo, ver `tasksTruncated` abaixo, que agora
    // avisa na tela em vez de sumir tarefa em silêncio.
    const TASKS_FETCH_CAP = 5000;
    const completedSince = new Date(Date.now() - COMPLETED_TASKS_WINDOW_DAYS * 24 * 60 * 60 * 1000);

    const [tasksRaw, membersRaw, deals, whatsappInstance] = await Promise.all([
      prisma.task.findMany({
        where: {
          organizationId,
          ...taskListScopeWhere(scope),
          AND: [{ OR: [{ completedAt: null }, { completedAt: { gte: completedSince } }] }],
        },
        orderBy: [{ dueAt: "asc" }, { createdAt: "desc" }],
        take: TASKS_FETCH_CAP,
        // Task has large automation fields that this screen never reads.
        // Keep the RSC payload bounded when the agenda contains many rows.
        select: {
          id: true,
          type: true,
          title: true,
          description: true,
          dueAt: true,
          completedAt: true,
          createdAt: true,
          scheduledMessageText: true,
          scheduledMessageSentAt: true,
          scheduledMessageFailedAt: true,
          deal: {
            select: { id: true, name: true, value: true, stage: { select: { name: true } } },
          },
          contact: {
            // jobTitle/company/city: só pro preview da mensagem de WhatsApp
            // programada renderizar {cargo}/{empresa}/{cidade} de verdade no
            // detalhe da tarefa (ver task-detail-modal.tsx) — o envio real
            // (lib/tasks/scheduled-whatsapp.ts) busca o Contact completo à
            // parte, então isso aqui só afeta o que a pessoa VÊ na prévia.
            select: { id: true, name: true, phone: true, whatsapp: true, source: true, email: true, jobTitle: true, company: true, city: true },
          },
          owner: { select: { id: true, name: true, image: true } },
          companion: { select: { id: true, name: true } },
        },
      }),
      prisma.organizationUser.findMany({
        where: { organizationId, active: true },
        orderBy: { createdAt: "asc" },
        select: { userId: true, user: { select: { id: true, name: true } } },
      }),
      // Escopado igual as tarefas (mesmo `scope`, "shareAgenda") — antes
      // buscava TODO negócio OPEN da organização inteira, sem escopo nenhum
      // e sem teto, pra alimentar só o seletor "trocar de negócio" do editor
      // de tarefa. Numa organização com milhares de negócios, isso sozinho
      // já é uma consulta pesada em TODA visita à Agenda, de qualquer papel
      // (inclusive Consultor, que nem deveria ver negócio de outra pessoa
      // nesse seletor). `take` como rede de segurança pro mesmo cenário raro
      // de organização muito grande mesmo dentro do próprio escopo — o
      // seletor já tem busca (ver components/select.tsx), não precisa do
      // negócio inteiro carregado de antemão pra ser útil.
      prisma.deal.findMany({
        where: { organizationId, status: "OPEN", ...dealScopeWhere(scope) },
        orderBy: { name: "asc" },
        select: { id: true, name: true },
        take: 1000,
      }),
      // Eventos do Google Agenda NÃO entram mais aqui — o Google é uma
      // dependência externa (rede, disponibilidade, latência variável fora
      // do nosso controle) e travava a página inteira até responder, mesmo
      // com timeout de 8s (ver lib/google-calendar-oauth.ts). Agora o
      // cliente busca via useGoogleCalendarEvents() (uma única vez, em
      // AgendaClient — ver comentário lá), DEPOIS que a grade principal já
      // está na tela — se o Google demorar ou falhar, só o bloco dele fica
      // esperando/mostra que não conectou, nunca bloqueia tarefa nenhuma do CRM.
      resolveConnectedInstance(organizationId, userId),
    ]);
    // Se meu WhatsApp não está conectado, o convite de videochamada (ver
    // MeetingInviteDialog) nem oferece a opção de enviar — só o botão de
    // agenda Google continua disponível.
    const isWhatsAppConnected = !!whatsappInstance;
    // Bateu exatamente no teto → quase certo que existe mais tarefa que não
    // veio (não dá pra saber o total real sem um count() à parte, que
    // custaria uma consulta extra numa tela que já carrega bastante coisa —
    // "bateu no teto" já é sinal suficiente pra avisar).
    const tasksTruncated = tasksRaw.length === TASKS_FETCH_CAP;

    const avatarMap = await resolveAvatarUrlMap(tasksRaw.map((t) => t.owner.image));
    const tasks = tasksRaw.map((task) => ({
      ...task,
      deal: task.deal
        ? {
            id: task.deal.id,
            name: task.deal.name,
            value: task.deal.value != null ? Number(task.deal.value) : null,
            stageName: task.deal.stage?.name ?? null,
          }
        : null,
      contact: task.contact
        ? {
            id: task.contact.id,
            name: task.contact.name,
            phone: task.contact.phone ?? task.contact.whatsapp ?? null,
            source: task.contact.source ?? null,
            email: task.contact.email ?? null,
            jobTitle: task.contact.jobTitle ?? null,
            company: task.contact.company ?? null,
            city: task.contact.city ?? null,
          }
        : null,
      owner: {
        id: task.owner.id,
        name: task.owner.name,
        photoUrl: task.owner.image ? (avatarMap.get(task.owner.image) ?? null) : null,
      },
    }));

    const members = (
      scope.type === "owners" ? membersRaw.filter((m) => scope.ownerIds.includes(m.userId)) : membersRaw
    ).map((m) => m.user);

    return (
      <div className="space-y-5">
        <div className="pb-1">
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">Agenda</h1>
          <p className="mt-1 text-base text-neutral-500 dark:text-neutral-400">Atividades e compromissos do time</p>
        </div>
        <AgendaClient
          initialTasks={tasks}
          deals={deals}
          members={members}
          openNewTask={novo === "1"}
          isWhatsAppConnected={isWhatsAppConnected}
          googleParam={google}
          tasksTruncated={tasksTruncated}
        />
      </div>
    );
  });
}
