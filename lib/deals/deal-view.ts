/**
 * Tudo o que a visão do negócio (DealDetail) precisa, num lugar só.
 *
 * Usado pela página /negocios/[id] (render no servidor) e por
 * GET /api/deals/[id]/view, que alimenta o painel lateral do Kanban
 * expandido — a MESMA consulta e as MESMAS regras de acesso nos dois, para o
 * painel nunca mostrar algo diferente (ou a mais) do que a página mostraria.
 *
 * Precisa rodar dentro de runWithTenant(organizationId, ...).
 */
import { prisma } from "@/lib/prisma";
import { USER_PUBLIC_SELECT } from "@/lib/user-public";
import { resolveAvatarUrlMap } from "@/lib/r2";
import { getCurrentMembership } from "@/lib/current-membership";
import { canBypassRegistration } from "@/lib/deal-registration/rules";
import { dealScopeWhere } from "@/lib/deals/split";
import { findDealNeighbors } from "@/lib/deals/neighbors";
import { computeDealShares } from "@/lib/deals/split-shares";
import { getSharedScope } from "@/lib/share-groups";
import { lista50StageDisplayName } from "@/lib/lista-50";
import { listProposalsForDeal } from "@/lib/proposals/queries";
import { getOrCreateThreadForContact } from "@/lib/whatsapp/threads";
import { resolveConnectedInstance } from "@/lib/whatsapp/send";
import { findOpenCentralThreadForContact } from "@/lib/whatsapp/central-access";
import type { CustomFieldFormValues } from "@/components/custom-fields-fieldset";

export type DealViewViewer = {
  organizationId: string;
  userId: string;
  role: string | null | undefined;
};

export async function loadDealView(viewer: DealViewViewer, id: string, options: { withNeighbors: boolean }) {
  const { organizationId, userId, role } = viewer;
  const scope = await getSharedScope(organizationId, userId, role ?? undefined, "shareDeals");
  const dealRaw = await prisma.deal.findFirst({
    where: { id, organizationId, ...dealScopeWhere(scope) },
    include: {
      contact: {
        include: {
          qualifiedBy: { select: { name: true } },
          // Responsável do contato, mostrado/editado no card "Dados do contato".
          responsavel: { select: { name: true } },
        },
      },
      owner: { select: USER_PUBLIC_SELECT },
      stage: true,
      pipeline: { include: { stages: { orderBy: { order: "asc" } } } },
      // 200 mais recentes — negócio de relacionamento longo pode acumular
      // milhares de atividades (inclusive automáticas de troca de etapa).
      activities: { orderBy: { createdAt: "desc" }, include: { user: { select: USER_PUBLIC_SELECT } }, take: 200 },
      tasks: { orderBy: [{ dueAt: "asc" }, { createdAt: "desc" }] },
      lossReason: true,
      // Administradora escolhida no "Marcar como ganho" (só leitura).
      administrator: { select: { name: true } },
    },
  });

  if (!dealRaw) {
    // Fora do escopo: confere se existe na organização, para mostrar quem é o
    // responsável em vez de um "não encontrado" sem nenhuma pista.
    const stub = await prisma.deal.findFirst({
      where: { id, organizationId },
      select: { name: true, status: true, contact: { select: { name: true } }, owner: { select: { name: true } } },
    });
    if (!stub) return { kind: "not-found" as const };
    // Administrativo (e Dono) numa venda ganha de outro consultor: o trabalho
    // dele é o cadastro da cota — vai direto para a tela própria.
    if (stub.status === "WON") {
      const membership = await getCurrentMembership();
      if (membership?.active && canBypassRegistration(membership)) {
        return { kind: "redirect" as const, to: `/cadastros/${id}` };
      }
    }
    return {
      kind: "restricted" as const,
      dealName: stub.name,
      contactName: stub.contact.name,
      ownerName: stub.owner.name,
    };
  }

  // Divisão do negócio (co-responsáveis).
  const participantsRaw = await prisma.dealParticipant.findMany({
    where: { dealId: dealRaw.id },
    orderBy: { createdAt: "asc" },
    select: { userId: true, sharePercent: true, user: { select: { name: true, image: true } } },
  });
  const isCoOwner = participantsRaw.some((p) => p.userId === userId);
  // Co-responsável SEM acesso pelo cargo/equipe: vê e edita o negócio, mas não
  // passa o negócio adiante nem usa o WhatsApp pessoal do responsável.
  const coOwnerOnly = isCoOwner && !(scope.type === "all" || scope.ownerIds.includes(dealRaw.ownerId));

  const canSendAsSelf = ["OWNER", "MANAGER", "SUPERVISOR"].includes(role ?? "") && dealRaw.ownerId !== userId;

  // Mesma troca de nome que o Pipeline/Kanban já faz (ver app/(dashboard)/
  // pipeline/page.tsx): com a campanha "Lista dos 50" desligada, a etapa
  // salva como "Black November" aparece como "Leads Reobote" — sem isto
  // aqui, o breadcrumb/stepper deste negócio mostrava o nome cru salvo no
  // banco, diferente do que o Kanban mostrava pra MESMA etapa.
  const lista50Enabled = (await getCurrentMembership())?.lista50Enabled ?? false;

  // Fotos, metadados dos formulários e conexões do WhatsApp não dependem
  // entre si. Começam juntas depois que o negócio e a permissão existem.
  const [
    avatarMap,
    [membersRaw, lossReasons, customFields, creditTypes, jobTitles, sources, unreadCount, proposals, orgProposalSettings],
    ownerInstance,
    myInstance,
  ] = await Promise.all([
    resolveAvatarUrlMap([
      ...dealRaw.activities.map((a) => a.user.image),
      dealRaw.owner.image,
      ...participantsRaw.map((p) => p.user.image),
    ]),
    Promise.all([
      prisma.organizationUser.findMany({
        where: { organizationId, active: true },
        orderBy: { createdAt: "asc" },
        select: { user: { select: { id: true, name: true } } },
      }),
      prisma.lossReason.findMany({
        where: { organizationId, selectable: true },
        orderBy: { order: "asc" },
        select: { id: true, label: true },
      }),
      prisma.customFieldDefinition.findMany({
        where: { organizationId, entityType: "DEAL" },
        orderBy: { order: "asc" },
      }),
      prisma.creditType.findMany({
        where: { organizationId },
        orderBy: { order: "asc" },
        select: { id: true, label: true },
      }),
      prisma.jobTitle.findMany({
        where: { organizationId },
        orderBy: { order: "asc" },
        select: { id: true, label: true },
      }),
      prisma.leadSource.findMany({
        where: { organizationId },
        orderBy: { order: "asc" },
        select: { id: true, label: true },
      }),
      prisma.whatsAppMessage.count({
        where: { organizationId, thread: { contactId: dealRaw.contactId }, direction: "INBOUND", read: false },
      }),
      listProposalsForDeal(organizationId, dealRaw.id),
      prisma.organization.findUnique({
        where: { id: organizationId },
        select: { defaultProposalDescription: true },
      }),
    ]),
    resolveConnectedInstance(organizationId, dealRaw.ownerId),
    canSendAsSelf ? resolveConnectedInstance(organizationId, userId) : Promise.resolve(null),
  ]);

  const deal = {
    ...dealRaw,
    value: dealRaw.value ? Number(dealRaw.value) : null,
    grossValue: dealRaw.grossValue ? Number(dealRaw.grossValue) : null,
    customFieldValues: dealRaw.customFieldValues as CustomFieldFormValues | null,
    stage: { ...dealRaw.stage, name: lista50StageDisplayName(dealRaw.stage.name, lista50Enabled) },
    pipeline: {
      ...dealRaw.pipeline,
      stages: dealRaw.pipeline.stages.map((s) => ({ ...s, name: lista50StageDisplayName(s.name, lista50Enabled) })),
    },
    owner: {
      id: dealRaw.owner.id,
      name: dealRaw.owner.name,
      photoUrl: dealRaw.owner.image ? (avatarMap.get(dealRaw.owner.image) ?? null) : null,
    },
    activities: dealRaw.activities.map((a) => ({
      ...a,
      user: {
        name: a.user.name,
        photoUrl: a.user.image ? (avatarMap.get(a.user.image) ?? null) : null,
      },
    })),
  };

  const members = membersRaw.map((m) => m.user);
  // O responsável atual aparece no seletor mesmo se foi desativado depois.
  if (!members.some((m) => m.id === deal.owner.id)) {
    members.push({ id: deal.owner.id, name: `${deal.owner.name} (inativo)` });
  }

  // A conversa PADRÃO é sempre a do vendedor responsável pelo negócio: quem
  // olha o negócio de outro vendedor vê EXATAMENTE a conversa do celular do
  // dono do lead. Sem instância conectada, não tem como abrir chat aqui.
  const dealOwnerThread =
    !coOwnerOnly && ownerInstance?.status === "CONNECTED"
      ? await getOrCreateThreadForContact({ organizationId, instance: ownerInstance, contact: dealRaw.contact })
      : null;

  // Atendimento aberto na Central e de quem está vendo: o chat do negócio é o
  // da Central (o cliente nunca recebe por dois números).
  const openCentral = await findOpenCentralThreadForContact(organizationId, dealRaw.contact.id);
  const centralIsMine = openCentral?.assigneeId === userId;
  const whatsappThread = centralIsMine ? { id: openCentral!.id } : dealOwnerThread;

  // "Enviar como você": Dono, Gerente ou Supervisor vendo o negócio de outra
  // pessoa, com WhatsApp próprio conectado, podem trocar para o próprio
  // número. O padrão continua sendo a conversa do responsável.
  let sendAsAlternate: { threadId: string; label: string; defaultLabel: string } | null = null;
  if (canSendAsSelf && dealOwnerThread && !openCentral) {
    const myThread =
      myInstance?.status === "CONNECTED"
        ? await getOrCreateThreadForContact({ organizationId, instance: myInstance, contact: dealRaw.contact })
        : null;
    if (myThread) {
      sendAsAlternate = { threadId: myThread.id, label: "você", defaultLabel: dealRaw.owner.name };
    }
  }

  // Edição inline (lápis): dono do negócio, co-responsável, dono da conta ou
  // quem já enxerga este negócio por hierarquia (Gerente/Supervisor da
  // equipe do responsável — mesmo escopo que getSharedScope já usou acima
  // pra encontrar o negócio, e que o PUT /api/deals/[id] já aceita sem essa
  // restrição extra). Bug relatado 12/2026: Supervisor via o negócio do
  // consultor mas a tela escondia os campos editáveis dele.
  const canEditDetails =
    userId === dealRaw.ownerId || role === "OWNER" || role === "MANAGER" || role === "SUPERVISOR" || isCoOwner;

  const split = {
    // Só o responsável principal mexe na divisão.
    canEdit: userId === dealRaw.ownerId,
    shares: computeDealShares(
      dealRaw.ownerId,
      participantsRaw.map((p) => ({ userId: p.userId, sharePercent: p.sharePercent })),
    ).map((share) => {
      const person = share.isPrincipal
        ? { name: deal.owner.name, image: dealRaw.owner.image }
        : (participantsRaw.find((p) => p.userId === share.userId)?.user ?? { name: "", image: null });
      return {
        userId: share.userId,
        name: person.name,
        photoUrl: person.image ? (avatarMap.get(person.image) ?? null) : null,
        percent: share.percent,
        isPrincipal: share.isPrincipal,
      };
    }),
  };

  // Setas de anterior/próximo (mesma etapa do Kanban) — só na página; no
  // painel do Kanban a própria lista ao lado já é a fila.
  const neighbors = options.withNeighbors
    ? await findDealNeighbors({ organizationId, scope, deal: dealRaw })
    : { prevDealId: null, nextDealId: null };

  return {
    kind: "ok" as const,
    props: {
      deal,
      prevDealId: neighbors.prevDealId,
      nextDealId: neighbors.nextDealId,
      members,
      lossReasons,
      customFields,
      creditTypes: creditTypes.map((c) => ({ id: c.id, label: c.label })),
      jobTitles: jobTitles.map((j) => ({ id: j.id, label: j.label })),
      sources: sources.map((s) => ({ id: s.id, label: s.label })),
      hasUnreadWhatsApp: unreadCount > 0,
      whatsappThreadId: whatsappThread?.id ?? null,
      isWhatsAppConnected: !!whatsappThread,
      sendAsAlternate,
      canEditDetails,
      split,
      coOwnerOnly,
      currentUserRole: role ?? undefined,
      currentUserId: userId,
      proposals,
      defaultProposalDescription: orgProposalSettings?.defaultProposalDescription ?? "",
    },
  };
}

export type DealViewResult = Awaited<ReturnType<typeof loadDealView>>;
export type DealViewProps = Extract<DealViewResult, { kind: "ok" }>["props"];
