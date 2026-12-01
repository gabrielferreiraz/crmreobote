import { cookies } from "next/headers";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { dealScopeWhere } from "@/lib/deals/split";
import { getSharedScope } from "@/lib/share-groups";
import { fetchDealsList, aggregateDealValues, countDealsByStage, countDealsWithTaskByStage } from "@/lib/deals/list-query";
import { runWithTenant } from "@/lib/tenant-context";
import { getCurrentMembership } from "@/lib/current-membership";
import { lista50StageDisplayName } from "@/lib/lista-50";
import { PIPELINE_LAST_ID_COOKIE, PIPELINE_LAST_VIEW_COOKIE } from "@/lib/pipeline-last-selected";
import { PipelineView } from "./pipeline-view";
import type { Deal } from "./kanban-board";

export default async function PipelinePage({
  searchParams,
}: {
  searchParams: Promise<{ pipelineId?: string; novo?: string; view?: string; status?: string; closedFrom?: string; closedTo?: string }>;
}) {
  const session = await auth();
  const organizationId = session!.user.organizationId!;
  const userId = session!.user.id;
  const { pipelineId: pipelineIdParam, novo, view, status, closedFrom, closedTo } = await searchParams;
  // Link "Fechado no mês" do Início (ver app/(dashboard)/page.tsx) — abre
  // direto na Lista, já filtrado por status/período, sem precisar que a
  // pessoa configure isso na mão. `view`/`initialListaFilter` são
  // independentes de propósito: um link pode querer só trocar de visão, só
  // filtrar, ou os dois juntos. Só repassa status se for um dos 3 valores de
  // verdade (nunca confia cego em query string vinda de fora).
  const openLista = view === "lista";
  const validStatus: "OPEN" | "WON" | "LOST" | undefined =
    status === "OPEN" || status === "WON" || status === "LOST" ? status : undefined;
  const initialListaFilter =
    validStatus || closedFrom || closedTo ? { status: validStatus, closedFrom, closedTo } : null;
  // Cookie do último funil escolhido (ver PIPELINE_LAST_ID_COOKIE) — 2ª
  // prioridade, atrás só de um `?pipelineId=` explícito na URL. É o que
  // resolve um link ESTÁTICO de volta pro Pipeline (sem esse parâmetro, ex.:
  // "← Pipeline" no detalhe do negócio) continuar no funil que a pessoa
  // tinha escolhido, em vez de sempre cair no padrão de novo.
  const cookieStore = await cookies();
  const lastPipelineId = cookieStore.get(PIPELINE_LAST_ID_COOKIE)?.value;
  const savedView = cookieStore.get(PIPELINE_LAST_VIEW_COOKIE)?.value;
  const initialView: "kanban" | "lista" =
    view === "lista" ? "lista" : view === "kanban" ? "kanban" : savedView === "lista" ? "lista" : "kanban";

  return runWithTenant(organizationId, async () => {
    // Agrupa todas as consultas de metadados e escopo que não dependem do funil
    // ativo em uma única chamada paralela. Isso elimina um waterfall sequencial de
    // 5 consultas ao banco e reduz o tempo de carregamento da página drasticamente.
    const [
      scope,
      pipelinesRaw,
      allMembersRaw,
      lossReasons,
      creditTypes,
      leadSources,
      jobTitles,
      membership,
    ] = await Promise.all([
      getSharedScope(organizationId, userId, session!.user.role, "shareDeals"),
      prisma.pipeline.findMany({
        where: { organizationId },
        orderBy: { order: "asc" },
        include: { stages: { orderBy: { order: "asc" } } },
      }),
      prisma.organizationUser.findMany({
        where: { organizationId },
        orderBy: [{ active: "desc" }, { createdAt: "asc" }],
        include: { user: { select: { id: true, name: true } }, team: { select: { id: true, name: true } } },
      }),
      prisma.lossReason.findMany({
        where: { organizationId },
        orderBy: { order: "asc" },
      }),
      prisma.creditType.findMany({
        where: { organizationId },
        orderBy: { order: "asc" },
      }),
      // Listas canônicas de Origem/Cargo (mesmas tabelas de configuracoes/
      // origens e configuracoes/cargos) — o Kanban busca só uma página por
      // etapa (ver abaixo), então não dá mais pra derivar as opções do
      // filtro só do que já carregou (uma etapa com poucos itens não teria
      // as opções que só aparecem em outra). kanban-board.tsx combina isso
      // com o que estiver carregado na tela, igual contacts-table.tsx já faz.
      prisma.leadSource.findMany({ where: { organizationId }, orderBy: { order: "asc" } }),
      prisma.jobTitle.findMany({ where: { organizationId }, orderBy: { order: "asc" } }),
      // Já consultado pelo layout nesta requisição (cache), não repete a ida ao banco.
      getCurrentMembership(),
    ]);

    // Com a Lista dos 50 desligada, a etapa da campanha aparece com outro nome
    // (e, por consequência, sem o visual Black no Kanban).
    const lista50Enabled = membership?.lista50Enabled ?? false;
    const pipelines = pipelinesRaw.map((p) => ({
      ...p,
      stages: p.stages.map((s) => ({ ...s, name: lista50StageDisplayName(s.name, lista50Enabled) })),
    }));

    const activePipeline =
      pipelines.find((p) => p.id === pipelineIdParam) ??
      pipelines.find((p) => p.id === lastPipelineId) ??
      pipelines.find((p) => p.isDefault) ??
      pipelines[0];

    if (!activePipeline) {
      return <p className="text-neutral-400 dark:text-neutral-500">Nenhum pipeline configurado.</p>;
    }

    // Kanban e Lista têm necessidades diferentes: a Lista usa paginação de
    // verdade (ver deals-list.tsx e GET /api/deals) — essa é só a 1ª página,
    // no tamanho padrão do seletor de itens por página, pra abrir a tela sem
    // precisar de um fetch extra. O Kanban só mostra OPEN, mas — diferente de
    // antes — também busca limitado, por ETAPA (uma página por coluna, com
    // "carregar mais" client-side em kanban-board.tsx), em vez de tentar
    // trazer o funil OPEN inteiro numa consulta só: com dezenas de milhares
    // de negócios reais, "buscar tudo de uma vez" não escala (medido: uma
    // consulta de até 5000 linhas levava vários segundos de SSR sozinha, e um
    // teto fixo ainda cortava negócio de verdade em silêncio quando excedido).
    // Uma consulta só (não uma por etapa): cada operação do Prisma aqui abre a
    // própria transação curta pra RLS (ver withTenantRls em lib/prisma.ts) —
    // buscar por etapa em paralelo (uma consulta + 3 de enriquecimento cada)
    // multiplicava demais o número de transações/conexões simultâneas contra
    // um Postgres remoto e chegou a estourar o timeout de 15s por operação
    // com o pool sobrecarregado. Uma única busca, com teto bem menor que o
    // 5000 de antes, e depois agrupada por etapa em memória — ainda assim é
    // sempre completo (nada cortado em silêncio): countDealsByStage abaixo dá
    // o total de verdade de cada coluna, e "carregar mais" busca só a etapa
    // que precisa, uma de cada vez, quando o usuário realmente rola até lá.
    const KANBAN_INITIAL_CAP = 400;
    const LISTA_DEFAULT_PAGE_SIZE = 50;

    const listaFilterParams = { organizationId, pipelineId: activePipeline.id, scope, status: "OPEN" as const };
    const kanbanFilterParams = { organizationId, pipelineId: activePipeline.id, scope, status: "OPEN" as const };
    // So a visualizacao ativa ocupa o banco na primeira carga. A outra usa
    // os mesmos endpoints dos filtros quando for aberta pela primeira vez.
    const initialKanbanLoaded = initialView === "kanban";
    const initialListaLoaded = initialView === "lista" && !initialListaFilter;

    // "Saúde da etapa" (% com tarefa pendente) entra NESTE lote paralelo, não
    // mais numa consulta sequencial depois dele: antes dependia de saber
    // quais etapas tinham negócio (pra não consultar etapa vazia), o que só
    // era conhecido depois de countDealsByStage resolver — um degrau de
    // cascata inteiro só por isso. Agora countDealsWithTaskByStage é UMA
    // consulta agregada (ver lib/deals/list-query.ts) que já devolve só as
    // etapas com resultado, então passar a lista completa de etapas não
    // custa consulta extra nenhuma e o degrau some.
    const [openStatsByStage, kanbanDeals, listaDeals, listaTotalCount, listaSums, openWithTaskByStage] = await Promise.all([
      // {count, sumValue} por etapa — sumValue corrige um bug real do
      // cabeçalho da coluna, que antes somava só os negócios já CARREGADOS
      // (uma página), errado em qualquer etapa com mais de uma página.
      initialKanbanLoaded
        ? countDealsByStage(kanbanFilterParams)
        : Promise.resolve<Record<string, { count: number; sumValue: number }>>({}),
      initialKanbanLoaded
        ? fetchDealsList({ ...kanbanFilterParams, take: KANBAN_INITIAL_CAP })
        : Promise.resolve([]),
      initialListaLoaded
        ? fetchDealsList({ ...listaFilterParams, take: LISTA_DEFAULT_PAGE_SIZE })
        : Promise.resolve([]),
      initialListaLoaded
        ? prisma.deal.count({
            where: { organizationId, pipelineId: activePipeline.id, status: "OPEN", ...dealScopeWhere(scope) },
          })
        : Promise.resolve(0),
      initialListaLoaded
        ? aggregateDealValues(listaFilterParams)
        : Promise.resolve({ wonSum: 0, lostSum: 0, totalSum: 0 }),
      initialKanbanLoaded
        ? countDealsWithTaskByStage(kanbanFilterParams, activePipeline.stages.map((s) => s.id))
        : Promise.resolve<Record<string, number>>({}),
    ]);
    const initialKanbanByStage: Record<string, Deal[]> = {};
    for (const deal of kanbanDeals) {
      (initialKanbanByStage[deal.stageId] ??= []).push(deal);
    }
    const openCountByStage: Record<string, number> = {};
    for (const [stageId, stats] of Object.entries(openStatsByStage)) openCountByStage[stageId] = stats.count;

    // Uma consulta só, cobrindo ativos e inativos — `active desc` já deixa os
    // ativos primeiro (em createdAt asc entre si), então dá pra derivar
    // `membersRaw` (só ativos, usado pra atribuir/criar negócio) filtrando em
    // memória em vez de repetir a mesma consulta com um `where` mais estreito.
    const membersRaw = allMembersRaw.filter((m) => m.active);

    const members =
      scope.type === "owners"
        ? membersRaw.filter((m) => scope.ownerIds.includes(m.userId))
        : membersRaw;

    // Inclui inativos aqui — diferente de `members` acima, o filtro da lista
    // precisa achar negócios de quem já saiu do time.
    const allMembersForFilter =
      scope.type === "owners"
        ? allMembersRaw.filter((m) => scope.ownerIds.includes(m.userId))
        : allMembersRaw;

  const isOwner = session!.user.role === "OWNER";
  const isManager = ["OWNER", "MANAGER"].includes(session!.user.role ?? "");
  // Filtro de equipe no seletor de Responsável (Kanban/Lista) — pedido
  // explícito: "quem pode filtrar e ver são apenas Supervisores, Gerentes e
  // Donos". Um Consultor nunca recebe opção de equipe nenhuma (array vazio —
  // as telas do Pipeline não checam papel, só o que chega aqui já filtrado).
  const canFilterByTeam = isManager || session!.user.role === "SUPERVISOR";
  // Mesmo padrão de teamFilterOptions em lib/reports/commercial-data.ts:
  // distinto por Team.id a partir de quem já é visível (allMembersForFilter,
  // já escopado por papel) — nunca abre acesso a mais gente/equipe do que o
  // escopo normal já permitia, só dá um jeito novo de filtrar dentro dele.
  const teams = canFilterByTeam
    ? Array.from(
        new Map(allMembersForFilter.filter((m) => m.teamId && m.team).map((m) => [m.teamId!, m.team!.name])),
        ([id, name]) => ({ id, name }),
      )
    : [];
  // Liberado pra todo mundo — a rota (app/api/deals/bulk-send-message) já
  // revalida a seleção contra getDealScope/scopeWhere do próprio papel de
  // quem chama, então um Consultor só consegue mesmo mandar mensagem pros
  // negócios que já são dele, nunca de outra pessoa.
  const canBulkMessage = true;

  return (
    // Sem <h1>Pipeline</h1> + nome do funil aqui de propósito — redundante
    // com o seletor de funil que já mostra o mesmo nome logo abaixo (ver
    // PipelineView), e como Pipeline não tem scroll de página (só o board
    // rola por dentro, ver app-main.tsx/APP_SHELL_ROUTES), cada linha daqui
    // de cima é altura a menos sobrando pra coluna do Kanban.
    <div className="flex h-full min-h-0 flex-col gap-4">
      <PipelineView
        pipelineId={activePipeline.id}
        pipelines={pipelines.map((p) => ({
          id: p.id,
          name: p.name,
          stages: p.stages.map((s) => ({ id: s.id, name: s.name })),
        }))}
        stages={activePipeline.stages}
        initialKanbanByStage={initialKanbanByStage}
        initialKanbanCountByStage={openCountByStage}
        initialKanbanSumByStage={Object.fromEntries(
          Object.entries(openStatsByStage).map(([stageId, stats]) => [stageId, stats.sumValue]),
        )}
        initialKanbanWithTaskByStage={openWithTaskByStage}
        initialKanbanLoaded={initialKanbanLoaded}
        initialListaDeals={listaDeals}
        listaTotalCount={listaTotalCount}
        listaSums={listaSums}
        initialListaLoaded={initialListaLoaded}
        initialView={initialView}
        currentUserId={userId}
        members={members.map((m) => m.user)}
        allMembers={allMembersForFilter.map((m) => ({ ...m.user, active: m.active, teamId: m.teamId }))}
        teams={teams}
        lossReasons={lossReasons.map((r) => ({ id: r.id, label: r.label }))}
        creditTypes={creditTypes.map((c) => ({ id: c.id, label: c.label }))}
        leadSources={leadSources.map((s) => ({ label: s.label }))}
        jobTitles={jobTitles.map((j) => ({ label: j.label }))}
        isOwner={isOwner}
        canBulkDelete={isManager}
        // Botão sempre visível, não só pra Dono/Gerente — qualquer papel já
        // pode IMPORTAR (POST /api/deals/import usa requireSession, sem
        // checagem de role), então qualquer um também precisa conseguir ver
        // o próprio histórico. A tela em si só mostra os lotes que a pessoa
        // logada criou (ver GET /api/deals/import/history) — dono/gerente
        // que não importou nada só vê a lista vazia, nunca lote de outro.
        canViewImportHistory={true}
        canBulkMessage={canBulkMessage}
        openNewDeal={novo === "1"}
        openLista={openLista}
        initialListaFilter={initialListaFilter}
      />
    </div>
  );
  });
}
