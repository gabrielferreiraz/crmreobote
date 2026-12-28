/**
 * Busca e computa TODOS os dados do relatório Comercial (funil, faturamento,
 * ranking do time, WhatsApp, meta do mês) — extraído de
 * app/(dashboard)/relatorios/page.tsx, que antes fazia essa conta inteira
 * (~1350 linhas) misturada com a montagem do JSX no mesmo arquivo de ~2200
 * linhas. page.tsx agora só resolve roteamento (Administrativo/Processos/
 * Facebook/Comercial) e renderiza — toda a orquestração de query fica aqui,
 * testável e navegável separada da apresentação.
 *
 * Retorna só os campos que a UI de fato usa (ver page.tsx) — as dezenas de
 * variáveis intermediárias usadas só pra CALCULAR esses campos (ex.:
 * ownerFilterSql, contactIdByThread) continuam privadas da função, não vazam
 * pro chamador.
 */

import { prisma, prismaRaw } from "@/lib/prisma";
import { Prisma } from "@/app/generated/prisma/client";
import { scopeWonDeltas, sumWonDeltas, wonSplitAdjustments } from "@/lib/deals/split";
import { formatCurrency, daysSince, formatDuration } from "@/lib/format";
import { getDealScope, scopeWhere, whatsappScopeWhere, type DealScope } from "@/lib/team-scope";
import { runWithTenant, setTenantOnTx } from "@/lib/tenant-context";
import {
  brazilDateStringToUTC,
  brazilEndOfDayUTC,
  brazilStartOfMonth,
  brazilDateKey,
  getBrazilParts,
} from "@/lib/timezone";
import { resolveAvatarUrlMap } from "@/lib/r2";
import { type LeaderboardEntry } from "@/components/leaderboard";
import { ONLINE_THRESHOLD_MS } from "@/lib/user-activity";
import { RISK_WINDOW_MS, RISK_THRESHOLD } from "@/lib/whatsapp/health-check";
import { buildQuickRanges, normalizeDateKeyRange, singleMonthLabel } from "@/lib/date-ranges";
import { getGoalTeamSnapshot, suggestedGoalValue } from "@/lib/goals/suggestion";
import { defaultTrendWindow, buildDailyBuckets, findBucket } from "@/lib/reports/trend";
import { isCompareMode, resolveComparePeriod } from "@/lib/reports/period-compare";
import { dealTagWhere, normalizeReportTags } from "@/lib/reports/tags";
import { normalizeReportPeople } from "@/lib/reports/people-filter";
import { aggregateFunnelMovements } from "@/lib/reports/funnel-movements";
import type { Session } from "next-auth";

export async function getCommercialReportData(params: {
  organizationId: string;
  userId: string;
  session: Session;
  pipelineIdParam?: string;
  fromParam?: string;
  toParam?: string;
  /**
   * "all" = Tudo escolhido explicitamente no filtro (ver date-range-filter.tsx)
   * — precisa de um marcador PRÓPRIO porque fromParam/toParam ausentes
   * sozinhos são ambíguos (podem significar "escolheu Tudo" OU "nunca
   * escolheu nada"), e essa ambiguidade era exatamente o bug de "Tudo"
   * silenciosamente virar "Este mês" (o `defaultRange` abaixo entrava mesmo
   * quando a pessoa tinha escolhido Tudo de propósito).
   */
  rangeParam?: string;
  /** Equipes/consultores escolhidos (?who=..., repetido). A combinação usa união. */
  whoParams?: string[];
  /** Tags escolhidas no filtro (?tag=…, repetido) — o negócio entra se o CONTATO tem alguma delas (ver lib/reports/tags.ts). */
  tagParams?: string[];
  /** "mirror" | "month" | "last3" | "year" | "custom" — ver
   * lib/reports/period-compare.ts pro significado EXATO de cada um.
   * Ausente/valor desconhecido = comparação desligada (comportamento de
   * sempre, sem nenhum delta na tela). */
  compareParam?: string;
  /** "YYYY-MM-DD" — só usado (e só precisa vir preenchido) quando compareParam === "custom". */
  compareFromParam?: string;
  compareToParam?: string;
  /** Leitura da organização inteira (área Administrativo, ver lib/reports/scope.ts); sem isto vale o escopo do papel. */
  orgWide?: boolean;
  topic?: string;
  /** "ativos" | "inativos" | "todos" (?situacao=…). Ausente/desconhecido = comportamento de sempre (ver `situacao` abaixo). */
  situacaoParam?: string;
}) {
  const {
    organizationId,
    userId,
    session,
    pipelineIdParam,
    fromParam,
    toParam,
    rangeParam,
    whoParams,
    tagParams,
    compareParam,
    compareFromParam,
    compareToParam,
    orgWide = false,
    topic = "resumo",
    situacaoParam,
  } = params;

  return runWithTenant(organizationId, async () => {
  // "all" = a exportação em Excel, que leva todas as abas de uma vez.
  const loadAll = topic === "all";
  const loadSummary = loadAll || topic === "resumo";
  const loadSales = loadAll || topic === "vendas";
  const loadFunnel = loadAll || topic === "funil";
  const loadTeam = loadAll || topic === "equipe";
  const includeWhatsapp = loadAll || topic === "whatsapp";
  // `pipelines` não depende de `scope`/`visibleMembers` (só de organizationId)
  // — roda em paralelo com a resolução do escopo em vez de esperar ela
  // terminar à toa (getDealScope faz sua própria consulta pra Gerente/
  // Supervisor, ver lib/team-scope.ts).
  const [scope, pipelines] = await Promise.all([
    orgWide ? Promise.resolve<DealScope>({ type: "all" }) : getDealScope(organizationId, userId, session!.user.role),
    prisma.pipeline.findMany({
      where: { organizationId },
      orderBy: { order: "asc" },
      include: { stages: { orderBy: { order: "asc" } } },
    }),
  ]);

  // Membros que esta pessoa já enxerga no escopo normal dela — vira tanto as
  // opções do filtro por equipe/responsável abaixo quanto a base do ranking
  // de equipes. O filtro só ESTREITA o que já era visível, nunca abre acesso
  // a mais gente do que o papel do usuário já permite.
  const allScopedMembers = await prisma.organizationUser.findMany({
    where: { organizationId, ...(scope.type === "owners" ? { userId: { in: scope.ownerIds } } : {}) },
    select: {
      active: true,
      userId: true,
      teamId: true,
      team: { select: { id: true, name: true } },
      user: { select: { name: true } },
      lastActiveAt: true,
    },
  });
  // Só os ativos — base de tudo que já era "time atual" (pipeline aberto,
  // WhatsApp, rankings sem o filtro Situação).
  const activeScopedMembers = allScopedMembers.filter((m) => m.active);
  // Filtro "Situação" (?situacao=ativos|inativos|todos): deixa puxar equipe/
  // consultor INCLUINDO quem foi desativado mas continua vinculado à equipe
  // (o teamId nunca é apagado ao desativar). Sem o parâmetro, nada muda —
  // `visibleMembers` segue sendo só os ativos, como sempre foi.
  const situacao =
    situacaoParam === "ativos" || situacaoParam === "inativos" || situacaoParam === "todos" ? situacaoParam : null;
  const visibleMembers =
    situacao === "todos"
      ? allScopedMembers
      : situacao === "inativos"
        ? allScopedMembers.filter((m) => !m.active)
        : activeScopedMembers;
  // Quem CONTA como time atual pro relatório — negócio ABERTO de quem já
  // saiu da empresa continua no banco com o ownerId de sempre (não é
  // reatribuído sozinho quando alguém é desativado, ver mesmo raciocínio em
  // lib/tv-dashboard.ts) — sem filtrar isso, "Funil por etapa"/"Negócios
  // abertos" contava pipeline de gente que não trabalha mais aqui, inflando
  // o volume "hoje" muito acima do funil de prospecção real (pedido
  // explícito, relato ao vivo comparando com o Pipeline de verdade). Só pra
  // status OPEN — Ganho/Perdido continua somando TODO mundo, mesmo quem já
  // saiu: receita já fechada é real e não deveria sumir do histórico só
  // porque quem vendeu não está mais na empresa (mesma decisão de "Total
  // ganho" de sempre).
  const activeOwnerIds = activeScopedMembers.map((m) => m.userId);
  const activeOwnerIdSet = new Set(activeOwnerIds);

  // Interseção de "quem esta pessoa pode ver" (scope) com "quem ainda está
  // ativo" (activeOwnerIds), pras 3 consultas de negócio ABERTO abaixo.
  // NUNCA um `{ ownerId: {in: activeOwnerIds}, ...scopeWhere(scope) }` —
  // scopeWhere também devolve uma chave `ownerId` quando scope.type ===
  // "owners", e a que vem depois no spread APAGA a de cima inteira (mesma
  // chave), em vez de somar as duas condições — um filtro "só ativos"
  // silenciosamente viraria "só quem o escopo já deixava ver", perdendo o
  // filtro de ativo bem no meio-termo entre gerente/supervisor com equipe
  // (scope type "owners") e dono (scope type "all"). Devolve só a
  // INTERSEÇÃO, pronta pra usar como `ownerId:` direto — sem espalhar
  // scopeWhere(effectiveScope) de novo em cima nessas 3 consultas.
  function activeOpenOwnerFilter(scope: DealScope): { in: string[] } {
    if (scope.type === "owners") {
      return { in: scope.ownerIds.filter((id) => activeOwnerIdSet.has(id)) };
    }
    return { in: activeOwnerIds };
  }

  const teamFilterOptions = Array.from(
    new Map(visibleMembers.filter((m) => m.teamId && m.team).map((m) => [m.teamId!, m.team!.name])),
    ([id, name]) => ({ id, name }),
  );
  const memberFilterOptions = visibleMembers.map((m) => ({ id: m.userId, name: m.active ? m.user.name : `${m.user.name} (inativo)` }));

  // `who` se repete na URL. Equipes e consultores convivem no mesmo painel e
  // são unidos abaixo, sem uma escolha apagar a outra.
  const selectedPeople = normalizeReportPeople(whoParams);
  const visibleTeamIds = new Set(teamFilterOptions.map((team) => team.id));
  const visibleOwnerIds = new Set(memberFilterOptions.map((member) => member.id));
  const filterTeamIds = new Set(
    selectedPeople
      .filter((value) => value.startsWith("team:"))
      .map((value) => value.slice(5))
      .filter((id) => visibleTeamIds.has(id)),
  );
  const filterOwnerIds = new Set(
    selectedPeople
      .filter((value) => value.startsWith("owner:"))
      .map((value) => value.slice(6))
      .filter((id) => visibleOwnerIds.has(id)),
  );
  const hasPeopleFilter = filterTeamIds.size > 0 || filterOwnerIds.size > 0;

  let effectiveScope: DealScope = scope;
  if (hasPeopleFilter) {
    // União, não interseção: equipe A + consultor B mostra os membros de A e B.
    // Set evita dupla contagem quando B já pertence a uma equipe selecionada.
    const ids = new Set(filterOwnerIds);
    for (const member of visibleMembers) {
      if (member.teamId && filterTeamIds.has(member.teamId)) ids.add(member.userId);
    }
    effectiveScope = { type: "owners", ownerIds: Array.from(ids) };
  } else if (situacao === "ativos" || situacao === "inativos") {
    // "Só ativos"/"Só inativos" sem escolher equipe/pessoa: restringe a quem
    // tem essa situação (dentro do que o papel já enxerga).
    effectiveScope = { type: "owners", ownerIds: visibleMembers.map((m) => m.userId) };
  }
  const whatsappOwnerIds = effectiveScope.type === "owners"
    ? effectiveScope.ownerIds.filter((id) => activeOwnerIdSet.has(id))
    : activeOwnerIds;
  const hasWhatsappPromise = includeWhatsapp
    ? Promise.resolve(null)
    : prisma.whatsAppInstance.findFirst({
        where: { organizationId, kind: "PERSONAL", personalOwnerId: { in: whatsappOwnerIds } },
        select: { id: true },
      });
  const ownerScopeWhere = effectiveScope.type === "owners" ? { userId: { in: effectiveScope.ownerIds } } : {};
  // Activity usa userId; Task usa ownerId. Mantemos filtros separados para
  // que a visão de equipe não misture tarefas de pessoas fora do escopo.
  const taskOwnerScopeWhere = effectiveScope.type === "owners" ? { ownerId: { in: effectiveScope.ownerIds } } : {};
  // Ranking de equipes exige a visão irrestrita de base — um líder de equipe
  // só veria a própria equipe sozinha (não é comparação de verdade), e um
  // filtro ativo (equipe/pessoa específica) já não faz sentido comparar times.
  const showTeamRanking = scope.type === "all" && !hasPeopleFilter;

  // Tempo no CRM e contagem de alterações são dados sensíveis de desempenho —
  // só Dono/Gerente vê (reaproveita os papéis existentes, sem tela de
  // permissão nova por pessoa).
  const showTeamActivity = orgWide || session!.user.role === "OWNER" || session!.user.role === "MANAGER";

  // Período do relatório — só afeta negócios DECIDIDOS (ganhos/perdidos),
  // videochamadas e WhatsApp. O pipeline em aberto continua sempre "agora": não
  // faz sentido dizer que um negócio ainda aberto "é de março".
  // fromParam/toParam são dias civis de Brasília (calculados no navegador do
  // usuário, ver date-range-filter.tsx) — o servidor roda em UTC (ver
  // lib/timezone.ts), então `new Date("YYYY-MM-DDT00:00:00")` direto
  // interpretaria como meia-noite UTC, 3h adiantada da meia-noite real de
  // Brasília, deslocando o filtro inteiro.
  // Sem from/to/range na URL: cai no mesmo padrão "Este mês" do atalho do
  // filtro (buildQuickRanges()[0]) em vez de "Tudo" (histórico inteiro). Sem
  // isso, a 1ª visita (e qualquer navegação com a URL "em branco", antes do
  // redirect client-side de FiltersUrlRestore restaurar o último filtro
  // salvo) varria Deal/Contact/WhatsAppMessage inteiros sem filtro de data
  // nenhum — com a escala real da organização, isso sozinho já explicava a
  // tela travar ao abrir.
  // "Tudo" continua escolhível de propósito no filtro — mas precisa do
  // marcador `rangeParam === "all"` pra ser reconhecido aqui: sem ele, "Tudo"
  // e "nunca escolheu nada" chegavam exatamente iguais (from/to os dois
  // ausentes), e o `defaultRange` abaixo entrava pros dois casos — bug real
  // já em produção, quem escolhia "Tudo" no filtro via os números do "Este
  // mês" mesmo assim, sem nenhum aviso. `isAllTime` corta esse caminho antes
  // de qualquer coisa: com Tudo, rangeFrom/rangeTo ficam null direto, nem
  // olha fromParam/toParam/defaultRange.
  const isAllTime = rangeParam === "all";
  const requestedRange = normalizeDateKeyRange(fromParam, toParam);
  const defaultRange =
    isAllTime || requestedRange ? null : buildQuickRanges().find((q) => q.key === "this-month")!.range();
  const rangeFrom = isAllTime
    ? null
    : requestedRange
      ? brazilDateStringToUTC(requestedRange.from)
      : defaultRange
        ? brazilDateStringToUTC(defaultRange.from)
        : null;
  const rangeTo = isAllTime
    ? null
    : requestedRange
      ? brazilEndOfDayUTC(requestedRange.to)
      : defaultRange
        ? brazilEndOfDayUTC(defaultRange.to)
        : null;
  // "Não é PENDING" incluindo nulo (histórico anterior à coluna) — ver o ranking de videochamadas.
  const NOT_PENDING = [{ meetingOutcome: null }, { meetingOutcome: { not: "PENDING" as const } }];
  const dateWhere = (field: "closedAt" | "createdAt" | "sentAt" | "completedAt") =>
    rangeFrom || rangeTo
      ? { [field]: { ...(rangeFrom ? { gte: rangeFrom } : {}), ...(rangeTo ? { lte: rangeTo } : {}) } }
      : {};

  // Nome do mês por extenso quando o período selecionado bate com um mês
  // civil inteiro (qualquer um dos atalhos "Este mês"/"Mês passado"/"Há 2
  // meses"/"Há 3 meses", OU um período personalizado que por acaso caia
  // certinho num mês) — pedido explícito: o botão do filtro sozinho ("Há 2
  // meses") não diz QUAL mês é, então mostra em destaque no topo da tela
  // (ver relatorios/page.tsx). "Tudo" e "Este ano" nunca batem (não são um
  // mês só), ficam null de propósito — sem selo nenhum nesses casos.
  const effectiveFromStr = isAllTime ? null : requestedRange?.from || defaultRange?.from || null;
  const effectiveToStr = isAllTime ? null : requestedRange?.to || defaultRange?.to || null;
  const selectedMonthLabel =
    effectiveFromStr && effectiveToStr ? singleMonthLabel(effectiveFromStr, effectiveToStr) : null;

  // ─── Comparar período ("Comparar período" na UI, ver compare-period-filter.tsx)
  // Só faz sentido com um período ATUAL de limites reais — "Tudo" (rangeFrom/
  // rangeTo nulos) não tem "período anterior" nenhum pra nenhum dos 5 modos.
  // Todo o cálculo de datas mora em lib/reports/period-compare.ts (verificado
  // com bateria de testes antes de entrar aqui — ver histórico do PR) —
  // aqui só decide SE compara e alimenta a query com o período já resolvido.
  const compareMode = isCompareMode(compareParam) ? compareParam : null;
  const comparePeriod =
    compareMode && rangeFrom && rangeTo
      ? resolveComparePeriod(compareMode, rangeFrom, rangeTo, { from: compareFromParam, to: compareToParam })
      : null;

  const activePipeline =
    pipelines.find((p) => p.id === pipelineIdParam) ??
    pipelines.find((p) => p.isDefault) ??
    pipelines[0];

  // Filtro de funil pro RESTO do relatório (receita, ranking, cargo, motivo
  // de perda, etc.) — diferente de `activePipeline` acima (que sempre
  // resolve pra UM funil, porque o gráfico de etapas não tem como misturar
  // etapas de funis diferentes num funil só). Aqui, sem `pipelineId` na URL
  // = "todos os funis" (comportamento de sempre, nada muda pra quem não usa
  // o filtro nesta sessão) — só estreita quando o valor bate um funil de
  // verdade. Índice em Deal.pipelineId já existe (mesma coluna usada pelo
  // Kanban/Lista do Pipeline), então isso é um `WHERE` a mais barato, não
  // um filtro em memória.
  const pipelineFilter: { pipelineId?: string } =
    pipelineIdParam && pipelines.some((p) => p.id === pipelineIdParam) ? { pipelineId: pipelineIdParam } : {};

  // Filtro de TAGS — mesma ideia do de funil: estreita só as consultas de
  // NEGÓCIO (receita, ranking, cargo, motivo de perda, funil por etapa,
  // comparação de período), olhando as tags do contato do negócio. Atividade
  // (videochamada, ligação, tarefa) e WhatsApp seguem sem ele, pelo mesmo
  // motivo do funil: são métricas de pessoa/conversa, não de negócio. Meta do
  // mês também não (é sempre o time todo).
  const tags = normalizeReportTags(tagParams);
  const tagFilter = dealTagWhere(tags);
  const dealFilter = { ...pipelineFilter, ...tagFilter };

  // Janela do gráfico de evolução: exatamente o período escolhido; sem
  // filtro, cai pros últimos 6 meses (senão "Tudo" viraria um gráfico com
  // anos de histórico espremidos, ilegível).
  const { trendStart, trendEnd } = defaultTrendWindow(rangeFrom, rangeTo);
  // Janela acumulada do ano (01/01 até hoje, em Brasília) para a visão "Mês" do gráfico Valor ganho.
  const nowBrazil = getBrazilParts(new Date());
  const ytdStart = brazilDateStringToUTC(`${nowBrazil.year}-01-01`);
  const ytdEnd = brazilEndOfDayUTC(brazilDateKey(new Date()));
  const trendQueryStart = loadFunnel && ytdStart < trendStart ? ytdStart : trendStart;
  const trendQueryEnd = loadFunnel && ytdEnd > trendEnd ? ytdEnd : trendEnd;

  // UserDailyActivity.date é string "YYYY-MM-DD" em Brasília — usa a mesma
  // janela trendStart/trendEnd do gráfico de evolução (convertida pra chave
  // de dia), pra "Atividade da equipe" ficar no mesmo período do resto da
  // página em vez de uma janela solta e inconsistente.
  const activityFrom = brazilDateKey(trendStart);
  const activityTo = brazilDateKey(trendEnd);

  const [
    stageValues,
    funnelMovementActivities,
    funnelClosedByStage,
    openByOwner,
    wonByOwner,
    lostByOwner,
    lostByReason,
    meetingsAndVisitsByOwner,
    funnelActivityByOwner,
    completedTasksByOwner,
    wonDealsForTrend,
    wonByCreditType,
    dailyActivityRaw,
    compareWonAgg,
    compareLostCount,
    compareWonByCreditType,
    compareLostByReason,
    orgCreditTypes,
    proposalsBySenderStatus,
    splitDeltas,
  ] = await Promise.all([
    activePipeline && loadFunnel
      ? prisma.deal.groupBy({
          by: ["stageId"],
          where: {
            organizationId,
            pipelineId: activePipeline.id,
            status: "OPEN",
            ownerId: activeOpenOwnerFilter(effectiveScope),
            ...tagFilter,
          },
          _count: true,
          _sum: { value: true },
        })
      : Promise.resolve([]),
    activePipeline && loadFunnel
      ? prisma.activity.findMany({
          where: {
            organizationId,
            type: "SYSTEM",
            OR: [
              { body: { contains: "moveu o negócio de" } },
              { body: { contains: "moveu o negócio do funil" } },
              { body: { contains: "redistribuiu o negócio" } },
            ],
            ...dateWhere("createdAt"),
            deal: { is: {
              organizationId,
              pipelineId: activePipeline.id,
              ...scopeWhere(effectiveScope),
              ...tagFilter,
            } },
          },
          select: { dealId: true, body: true },
        })
      : Promise.resolve([]),
    activePipeline && loadFunnel
      ? prisma.deal.groupBy({
          by: ["status", "stageId"],
          where: {
            organizationId,
            pipelineId: activePipeline.id,
            status: { in: ["WON", "LOST"] },
            ...scopeWhere(effectiveScope),
            ...dateWhere("closedAt"),
            ...tagFilter,
          },
          _count: true,
        })
      : Promise.resolve([]),
    prisma.deal.groupBy({
      by: ["ownerId"],
      where: { organizationId, status: "OPEN", ownerId: activeOpenOwnerFilter(effectiveScope), ...dealFilter },
      _count: true,
      _sum: { value: true },
    }),
    prisma.deal.groupBy({
      by: ["ownerId"],
      where: { organizationId, status: "WON", ...scopeWhere(effectiveScope), ...dateWhere("closedAt"), ...dealFilter },
      _count: true,
      // grossValue junto — pedido explícito: card "Vendas brutas" ao lado
      // de "Vendas líquidas" (era "Total ganho") na Visão geral. Mesma
      // query, mesmo `where`, só mais uma soma — não vale abrir uma 2ª
      // consulta pro mesmo grupo de linhas só por causa de um campo a mais.
      _sum: { value: true, grossValue: true },
    }),
    prisma.deal.groupBy({
      by: ["ownerId"],
      where: { organizationId, status: "LOST", ...scopeWhere(effectiveScope), ...dateWhere("closedAt"), ...dealFilter },
      _count: true,
    }),
    (loadSummary || loadFunnel) ? prisma.deal.groupBy({
      by: ["lossReasonId"],
      where: { organizationId, status: "LOST", ...scopeWhere(effectiveScope), ...dateWhere("closedAt"), ...dealFilter },
      _count: true,
    }) : Promise.resolve([]),
    // Ranking de videochamadas + visitas: as duas são "foi falar com o lead direto"
    // (videochamada = online, visita = presencial), então o ranking soma as duas —
    // mas agrupado por type também, pra manter o detalhamento de quantas
    // foram de cada tipo (ver breakdown no card). Activity não tem
    // pipelineId direto (pode nem estar ligada a negócio nenhum), então não
    // aplica esse filtro — é uma métrica de pessoa, não de funil.
    // meetingOutcome entra no agrupamento pra alimentar também a taxa de
    // comparecimento (ver meetingVisitByUser abaixo) — mesma consulta,
    // sem custo extra de ida ao banco só pra isso.
    loadTeam ? prisma.activity.groupBy({
      by: ["userId", "type", "meetingOutcome"],
      // (NOT_PENDING explícito com `null`: `NOT { meetingOutcome: "PENDING" }`
      // vira SQL `NOT (x = 'PENDING')`, que DESCARTA as linhas com x nulo — o
      // histórico antigo inteiro. Medido: o ranking cairia de 2.188 pra 192.)
      // Data que vale = a do ENCONTRO (auditoria 09/2026): videochamada criada
      // em agosto e realizada em setembro contava em agosto, porque o filtro
      // era Activity.createdAt. Com tarefa ligada, vale o dueAt dela (a data
      // marcada); registro avulso (sem tarefa, ex.: histórico) continua pelo
      // createdAt. PENDING sem tarefa = sobra de tarefa apagada (ou criação
      // que falhou no meio) — encontro que nunca vai ter resultado, fica fora.
      where: {
        organizationId,
        type: { in: ["VIDEO_CALL", "VISIT"] },
        ...ownerScopeWhere,
        ...(rangeFrom || rangeTo
          ? {
              OR: [
                { task: { is: { dueAt: { ...(rangeFrom ? { gte: rangeFrom } : {}), ...(rangeTo ? { lte: rangeTo } : {}) } } } },
                { task: { is: { dueAt: null } }, ...dateWhere("createdAt") },
                { task: { is: null }, ...dateWhere("createdAt"), OR: NOT_PENDING },
              ],
            }
          : { OR: [{ task: { isNot: null } }, ...NOT_PENDING] }),
      },
      _count: true,
    }) : Promise.resolve([]),
    // "Quem movimentou mais o funil" (pedido explícito) — ligação, proposta e
    // mensagem de WhatsApp registradas na timeline do negócio/contato, além
    // das videochamadas/visitas que já têm o próprio card acima. Diferente de
    // VIDEO_CALL/VISIT, esses 3 tipos não têm "resultado" (meetingOutcome é
    // sempre PENDING/null neles — só faz sentido pra um encontro agendado
    // que pode ser remarcado/no-show) — a Activity já EXISTIR é o próprio
    // registro de que a ação aconteceu, então conta tudo, sem filtrar por
    // outcome. Mesmo motivo de meetingsAndVisitsByOwner pra não aplicar
    // pipelineFilter: é uma métrica de pessoa, não de funil específico.
    loadTeam ? prisma.activity.groupBy({
      by: ["userId", "type"],
      where: { organizationId, type: { in: ["CALL", "PROPOSAL", "WHATSAPP"] }, ...ownerScopeWhere, ...dateWhere("createdAt") },
      _count: true,
    }) : Promise.resolve([]),
    // Tarefas e Activities são coisas diferentes: uma Activity representa o
    // registro comercial, enquanto a Task representa o trabalho agendado.
    // Contar Task em um ranking próprio cobre os oito tipos sem duplicar as
    // Activities de ligação, proposta ou WhatsApp deste relatório.
    loadTeam ? prisma.task.groupBy({
      by: ["ownerId", "type"],
      where: {
        organizationId,
        completedAt: { not: null },
        ...taskOwnerScopeWhere,
        ...dateWhere("completedAt"),
      },
      _count: true,
    }) : Promise.resolve([]),
    (loadSummary || loadFunnel) ? prisma.deal.findMany({
      where: { organizationId, status: "WON", closedAt: { gte: trendQueryStart, lte: trendQueryEnd }, ...scopeWhere(effectiveScope), ...dealFilter },
      select: { closedAt: true, value: true },
    }) : Promise.resolve([]),
    // Faturamento por tipo de crédito — imóvel e veículo têm ticket e ciclo
    // de decisão bem diferentes, vale ver separado, não só o total misturado.
    loadSales ? prisma.deal.groupBy({
      by: ["creditType"],
      where: { organizationId, status: "WON", ...scopeWhere(effectiveScope), ...dateWhere("closedAt"), ...dealFilter },
      _count: true,
      _sum: { value: true },
    }) : Promise.resolve([]),
    showTeamActivity && loadTeam
      ? prisma.userDailyActivity.findMany({
          where: { organizationId, date: { gte: activityFrom, lte: activityTo }, ...ownerScopeWhere },
          select: { userId: true, date: true, activeSeconds: true, changeCount: true },
        })
      : Promise.resolve([]),
    // Ganhos/perdidos do período de COMPARAÇÃO (ver comparePeriod acima) —
    // mesmo escopo/funil do período atual, só a janela de data muda. null
    // quando a comparação está desligada (sem query extra nenhuma à toa).
    comparePeriod
      ? prisma.deal.aggregate({
          where: { organizationId, status: "WON", closedAt: { gte: comparePeriod.from, lte: comparePeriod.to }, ...scopeWhere(effectiveScope), ...dealFilter },
          _count: true,
          _sum: { value: true, grossValue: true },
        })
      : Promise.resolve(null),
    comparePeriod
      ? prisma.deal.count({
          where: { organizationId, status: "LOST", closedAt: { gte: comparePeriod.from, lte: comparePeriod.to }, ...scopeWhere(effectiveScope), ...dealFilter },
        })
      : Promise.resolve(0),
    // Faturamento por tipo de crédito do período de COMPARAÇÃO — mesma
    // consulta de wonByCreditType acima, só a janela de data muda. Alimenta
    // o % de diferença por linha da tabela "Faturamento por tipo de
    // crédito" (ver creditTypeBreakdown mais abaixo).
    comparePeriod && loadSales
      ? prisma.deal.groupBy({
          by: ["creditType"],
          where: { organizationId, status: "WON", closedAt: { gte: comparePeriod.from, lte: comparePeriod.to }, ...scopeWhere(effectiveScope), ...dealFilter },
          _count: true,
          _sum: { value: true },
        })
      : Promise.resolve([]),
    // Motivo de perda do período de COMPARAÇÃO — mesma consulta de
    // lostByReason acima, só a janela de data muda. Alimenta o % de
    // diferença por barra em "Por que perdemos negócios".
    comparePeriod && loadFunnel
      ? prisma.deal.groupBy({
          by: ["lossReasonId"],
          where: { organizationId, status: "LOST", closedAt: { gte: comparePeriod.from, lte: comparePeriod.to }, ...scopeWhere(effectiveScope), ...dealFilter },
          _count: true,
        })
      : Promise.resolve([]),
    // Tipos de crédito configurados de verdade pela organização (Configurações
    // → Tipos de crédito) — usado por bucketCreditType abaixo. Achado
    // investigando por que "Faturamento por tipo de crédito" só mostrava
    // "Outros": o código tinha só 2 categorias HARDCODED ("IMÓVEL"/"VEÍCULO",
    // maiúsculo) só que Deal.creditType é texto livre (copiado do label
    // configurado aqui, ver schema.prisma) — esta organização configurou
    // "Imóvel" (minúsculo) e "Automóvel" (não "Veículo"), então nenhum negócio
    // batia a comparação exata e tudo caía em "Outros" por engano.
    loadSales ? prisma.creditType.findMany({ where: { organizationId }, orderBy: { order: "asc" } }) : Promise.resolve([]),
    // Propostas comerciais (módulo Proposal, ver lib/proposals) — "enviada"
    // é sentAt no período (nunca apagado, nem se a proposta for cancelada
    // depois: cancelar não pode virar jeito de maquiar a conta), agrupado
    // por QUEM enviou (sentById — não deal.ownerId: negócio reatribuído
    // depois não pode reescrever quem enviou o quê) e pelo estado ATUAL, que
    // é o desfecho daquela coorte (aceita/recusada/refeita/cancelada, ou
    // ainda SENT = pendente). Coorte por data de envio, não por data de
    // resposta: aceitas nunca passam de enviadas, então a taxa fecha em ≤100%.
    // Sem pipelineFilter, mesmo motivo de meetingsAndVisitsByOwner: é métrica
    // de pessoa, não de funil específico.
    loadTeam ? prisma.proposal.groupBy({
      by: ["sentById", "status"],
      where: {
        organizationId,
        sentAt: { not: null, ...(rangeFrom ? { gte: rangeFrom } : {}), ...(rangeTo ? { lte: rangeTo } : {}) },
        ...(effectiveScope.type === "owners" ? { sentById: { in: effectiveScope.ownerIds } } : {}),
      },
      _count: true,
    }) : Promise.resolve([]),
    // Vendas divididas: as consultas acima contam pelo responsável principal
    // com valor cheio; com pessoa/equipe no recorte, estas correções fazem a
    // venda valer só a parte de quem está nele (ver lib/deals/split.ts). Sem
    // funil nem data aqui: cada bloco abaixo aplica os seus.
    scopeWonDeltas({ organizationId, scope: effectiveScope, filters: tagFilter }),
  ]);

  const inWindow = (date: Date | null, from: Date | null, to: Date | null) =>
    (!from || (date !== null && date >= from)) && (!to || (date !== null && date <= to));
  const splitInPipeline = splitDeltas.filter((d) => !pipelineFilter.pipelineId || d.pipelineId === pipelineFilter.pipelineId);
  const splitInPeriod = splitInPipeline.filter((d) => inWindow(d.closedAt, rangeFrom, rangeTo));
  const splitInCompare = comparePeriod
    ? splitInPipeline.filter((d) => inWindow(d.closedAt, comparePeriod.from, comparePeriod.to))
    : [];
  const splitTotals = sumWonDeltas(splitInPeriod);
  const compareSplitTotals = sumWonDeltas(splitInCompare);

  const openCount = openByOwner.reduce((sum, row) => sum + row._count, 0);
  const wonCount = wonByOwner.reduce((sum, w) => sum + w._count, 0) + splitTotals.count;
  const lostCount = lostByOwner.reduce((sum, l) => l._count + sum, 0);

  // "Comparar período" (compareData) é montado mais abaixo — junta os
  // números de negócio (ganho/perdido) calculados aqui embaixo.
  // compareWonCount/compareWonTotalValue/compareClosedCount ficam guardados
  // aqui, mesmo formato que closedCount/winRate/avgWonValue do período atual
  // logo abaixo — nunca duas fórmulas divergentes pra a "mesma" métrica.
  const compareWonCount = (compareWonAgg?._count ?? 0) + compareSplitTotals.count;
  const compareWonTotalValue = Number(compareWonAgg?._sum.value ?? 0) + compareSplitTotals.value;
  const compareWonGrossTotalValue = Number(compareWonAgg?._sum.grossValue ?? 0) + compareSplitTotals.grossValue;
  const compareClosedCount = compareWonCount + compareLostCount;

  // Só conta negócio já decidido (ganho ou perdido) — um negócio ainda em
  // aberto não é nem acerto nem erro, incluir ele no denominador penaliza
  // artificialmente times com pipeline saudável e cheio de negócio recente.
  const closedCount = wonCount + lostCount;
  const winRate = closedCount > 0 ? Math.round((wonCount / closedCount) * 100) : 0;

  const wonTotalValue = wonByOwner.reduce((sum, w) => sum + (w._sum.value ? Number(w._sum.value) : 0), 0) + splitTotals.value;
  // Vendas brutas — mesmo agrupamento de wonTotalValue (líquido), só somando
  // grossValue em vez de value. Pedido explícito: card "Vendas brutas" ao
  // lado de "Vendas líquidas" na Visão geral.
  const wonGrossTotalValue = wonByOwner.reduce((sum, w) => sum + (w._sum.grossValue ? Number(w._sum.grossValue) : 0), 0) + splitTotals.grossValue;
  const openTotalValue = openByOwner.reduce((sum, o) => sum + (o._sum.value ? Number(o._sum.value) : 0), 0);
  const avgWonValue = wonCount > 0 ? wonTotalValue / wonCount : 0;

  // Bucket DINÂMICO pelos tipos de crédito de verdade da organização
  // (Configurações → Tipos de crédito, ver orgCreditTypes acima) — antes
  // disto era hardcoded pra só 2 categorias fixas ("IMÓVEL"/"VEÍCULO", em
  // maiúsculo), mas Deal.creditType é texto livre copiado do `label`
  // configurado (ver schema.prisma), escolhido pela própria organização a
  // qualquer momento — batia por acaso quando alguém digitava exatamente
  // "IMÓVEL"/"VEÍCULO" maiúsculo, mas essa organização configurou "Imóvel"
  // (minúsculo) e "Automóvel" (nem "Veículo" existe) — nenhum negócio batia
  // a comparação exata e o gráfico inteiro caía em "Outros", relatado como
  // "não mostra o faturamento correto por tipo de crédito".
  //
  // "Outros" continua existindo, com um significado bem mais estreito e
  // honesto agora: só null/vazio (imensa maioria dos negócios migrados do
  // Agendor nunca tiveram esse campo preenchido — ver investigação, 1573 de
  // 1586 negócios ganhos) ou um tipo já renomeado/removido depois de um
  // negócio já ter sido salvo com o texto antigo. Função (não só um bloco
  // solto) porque roda duas vezes — período atual E período de comparação,
  // ver compareWonByCreditType — mesma regra de bucket pros dois, nunca
  // duas versões que podem divergir.
  const CREDIT_TYPE_PALETTE = ["#059669", "#64748b", "#d97706", "#7c3aed", "#0ea5e9", "#db2777"];
  const OUTROS_COLOR = "#a3a3a3";
  const NO_TYPE_KEY = "__SEM_TIPO__";
  const colorByLabel = new Map(orgCreditTypes.map((c, i) => [c.label, CREDIT_TYPE_PALETTE[i % CREDIT_TYPE_PALETTE.length]]));
  // Rótulos fora da lista atual (legado) ganham cor própria seguindo a paleta.
  const extraColors = new Map<string, string>();
  function colorFor(key: string): string {
    if (key === NO_TYPE_KEY) return OUTROS_COLOR;
    const known = colorByLabel.get(key);
    if (known) return known;
    if (!extraColors.has(key)) {
      extraColors.set(key, CREDIT_TYPE_PALETTE[(colorByLabel.size + extraColors.size) % CREDIT_TYPE_PALETTE.length]);
    }
    return extraColors.get(key)!;
  }
  function bucketCreditType(rows: { creditType: string | null; _count: number; _sum: { value: Prisma.Decimal | number | null } }[]) {
    const totals = new Map<string, { count: number; value: number }>();
    for (const c of rows) {
      // Sem "Outros" genérico: valor vazio vira "Sem tipo informado" e um
      // tipo já renomeado/removido aparece com o próprio texto antigo — cada
      // um em sua linha, pra o relatório detalhar tudo (pedido explícito).
      const raw = c.creditType?.trim();
      const key = raw ? raw : NO_TYPE_KEY;
      const prev = totals.get(key) ?? { count: 0, value: 0 };
      prev.count += c._count;
      prev.value += c._sum.value ? Number(c._sum.value) : 0;
      totals.set(key, prev);
    }
    return totals;
  }
  const toCreditTypeRow = (d: (typeof splitDeltas)[number]) => ({ creditType: d.creditType, _count: d.count, _sum: { value: d.value } });
  const creditTypeTotals = bucketCreditType([...wonByCreditType, ...(loadSales ? splitInPeriod.map(toCreditTypeRow) : [])]);
  const compareCreditTypeTotals = bucketCreditType([...compareWonByCreditType, ...(loadSales ? splitInCompare.map(toCreditTypeRow) : [])]);
  const creditTypeBreakdown = Array.from(creditTypeTotals.entries())
    .map(([key, t]) => ({
      key,
      label: key === NO_TYPE_KEY ? "Sem tipo informado" : key,
      color: colorFor(key),
      count: t.count,
      value: t.value,
      avgValue: t.count > 0 ? t.value / t.count : 0,
      // Valor do MESMO tipo de crédito no período de comparação — null
      // quando a comparação está desligada (diferente de 0, que significaria
      // "comparado e deu zero"; ver DeltaBadge, que trata os dois igual —
      // 0 também não gera badge, divisão por zero não tem % que faça sentido).
      compareValue: comparePeriod ? (compareCreditTypeTotals.get(key)?.value ?? 0) : null,
    }))
    .sort((a, b) => b.value - a.value);
  const creditTypeTotalValue = creditTypeBreakdown.reduce((sum, c) => sum + c.value, 0);

  const stageMovementCounts = aggregateFunnelMovements(activePipeline?.stages ?? [], funnelMovementActivities);
  const closedStageCounts = new Map(funnelClosedByStage.map((row) => [`${row.status}:${row.stageId}`, row._count]));
  if (activePipeline && loadFunnel) {
    for (const d of splitDeltas) {
      if (d.count === 0 || d.pipelineId !== activePipeline.id || !inWindow(d.closedAt, rangeFrom, rangeTo)) continue;
      const key = `WON:${d.stageId}`;
      closedStageCounts.set(key, (closedStageCounts.get(key) ?? 0) + d.count);
    }
  }
  const stageData = (activePipeline?.stages ?? []).map((stage) => {
    const match = stageValues.find((s) => s.stageId === stage.id);
    return {
      id: stage.id,
      name: stage.name,
      color: stage.color,
      count: match?._count ?? 0,
      value: match?._sum.value ? Number(match._sum.value) : 0,
      advanced: stageMovementCounts[stage.id]?.advanced ?? 0,
      won: closedStageCounts.get(`WON:${stage.id}`) ?? 0,
      lost: closedStageCounts.get(`LOST:${stage.id}`) ?? 0,
    };
  });

  // Pessoas necessárias nos rankings: membros visíveis e autores de
  // videochamadas/tarefas do período. Os totais históricos não dependem deste
  // cadastro de apresentação, então não precisam de outra consulta a Deal.
  const peopleIds = Array.from(
    new Set([
      ...meetingsAndVisitsByOwner.map((m) => m.userId),
      ...completedTasksByOwner.map((t) => t.ownerId),
      ...visibleMembers.map((m) => m.userId),
    ]),
  );
  const people = await prisma.user.findMany({
    where: { id: { in: peopleIds } },
    select: { id: true, name: true, image: true },
  });
  const avatarMap = await resolveAvatarUrlMap(people.map((p) => p.image));
  // Map em vez de .find() a cada chamada — personName/personPhoto rodam uma
  // vez por owner em vários rankings abaixo, então um scan linear por
  // chamada vira O(n²) sem necessidade nenhuma.
  const peopleById = new Map(people.map((p) => [p.id, p]));
  const personName = (id: string) => peopleById.get(id)?.name ?? "—";
  const personPhoto = (id: string) => {
    const image = peopleById.get(id)?.image;
    return image ? (avatarMap.get(image) ?? null) : null;
  };

  // Soma por usuário os rollups diários de UserDailyActivity dentro da janela
  // — activeDayCount conta só dias com uso de verdade (activeSeconds > 0),
  // não dias em que só uma alteração via API bateu sem heartbeat nenhum.
  const activityByUser = new Map<string, { activeSeconds: number; changeCount: number; activeDayCount: number }>();
  for (const row of dailyActivityRaw) {
    const prev = activityByUser.get(row.userId) ?? { activeSeconds: 0, changeCount: 0, activeDayCount: 0 };
    prev.activeSeconds += row.activeSeconds;
    prev.changeCount += row.changeCount;
    if (row.activeSeconds > 0) prev.activeDayCount += 1;
    activityByUser.set(row.userId, prev);
  }

  // Videochamada (online) e visita (presencial) contam junto no ranking — quem
  // mais foi falar com o lead direto, não importa o meio — mas cada tipo
  // continua contado à parte pra alimentar o "40 visitas e 10 videochamadas" no
  // detalhamento do card.
  //
  // Taxa de comparecimento (attended/noShow) usa a MESMA régua já
  // estabelecida em lib/meta-ads/attribution.ts: outcome null (histórico
  // anterior à coluna existir, nunca vai ter resposta) conta como
  // compareceu, nunca como no-show; RESCHEDULED e PENDING ficam de fora da
  // taxa — RESCHEDULED não é um resultado final (só foi remarcado, ainda
  // não se sabe se vai comparecer ou não), PENDING é uma Task ainda não
  // concluída (o resultado é perguntado só na conclusão dela — ver
  // ActivityMeetingOutcome no schema), contá-la como comparecida inflaria a
  // taxa com videochamada que ainda nem aconteceu.
  // rescheduledCount contado à parte (não é nem "realizada" nem entra no
  // denominador da taxa de comparecimento) — pedido explícito: precisa dar
  // pra enxergar separado quantas viraram remarcação, não só misturado num
  // "resto" implícito. Desde a correção em app/api/tasks/[id]/route.ts,
  // remarcar sempre fecha a Activity original com este outcome (nunca mais
  // fica "editada por cima"), então este número já reflete tentativas reais.
  const meetingVisitByUser = new Map<
    string,
    {
      meetingCount: number;
      visitCount: number;
      attendedCount: number;
      // attendedCount por tipo — pedido explícito: o card de "Videochamadas e
      // visitas realizadas" mostrava só o total combinado (attendedCount),
      // sem dar pra ver quanto disso era videochamada (online) e quanto era
      // visita (presencial). meetingCount/visitCount acima não servem pra
      // isso: contam TUDO agendado, não só o que foi de fato realizado.
      meetingAttendedCount: number;
      visitAttendedCount: number;
      noShowCount: number;
      rescheduledCount: number;
    }
  >();
  for (const row of meetingsAndVisitsByOwner) {
    const prev =
      meetingVisitByUser.get(row.userId) ??
      { meetingCount: 0, visitCount: 0, attendedCount: 0, meetingAttendedCount: 0, visitAttendedCount: 0, noShowCount: 0, rescheduledCount: 0 };
    if (row.type === "VIDEO_CALL") prev.meetingCount += row._count;
    else if (row.type === "VISIT") prev.visitCount += row._count;
    if (row.meetingOutcome === "NO_SHOW") prev.noShowCount += row._count;
    else if (row.meetingOutcome === "RESCHEDULED") prev.rescheduledCount += row._count;
    else if (row.meetingOutcome !== "PENDING") {
      prev.attendedCount += row._count;
      if (row.type === "VIDEO_CALL") prev.meetingAttendedCount += row._count;
      else if (row.type === "VISIT") prev.visitAttendedCount += row._count;
    }
    meetingVisitByUser.set(row.userId, prev);
  }

  // "Quem movimentou mais o funil" — ligação/proposta/WhatsApp registradas
  // (ver funnelActivityByOwner acima). Sem outcome pra separar (diferente
  // de meetingVisitByUser) — a Activity existir já É o registro de que
  // aconteceu.
  const funnelActivityByUser = new Map<string, { callCount: number; proposalCount: number; whatsappCount: number }>();
  for (const row of funnelActivityByOwner) {
    const prev = funnelActivityByUser.get(row.userId) ?? { callCount: 0, proposalCount: 0, whatsappCount: 0 };
    if (row.type === "CALL") prev.callCount += row._count;
    else if (row.type === "PROPOSAL") prev.proposalCount += row._count;
    else if (row.type === "WHATSAPP") prev.whatsappCount += row._count;
    funnelActivityByUser.set(row.userId, prev);
  }

  const completedTasksByUser = new Map<string, Map<string, number>>();
  for (const row of completedTasksByOwner) {
    const byType = completedTasksByUser.get(row.ownerId) ?? new Map<string, number>();
    byType.set(row.type, row._count);
    completedTasksByUser.set(row.ownerId, byType);
  }

  // ─── Quem CONTA como time atual pros rankings abaixo ───────────────────
  // As agregações históricas incluem quem já saiu da empresa (o negócio
  // antigo continua no banco com o ownerId original). Isso é correto pros totais de
  // HISTÓRICO DECIDIDO (faturamento, "Total ganho"/"Total perdido", winRate,
  // statusSlices, monthTrend, attendanceRateOverall etc. — dinheiro que a
  // empresa já ganhou/perdeu continua contando mesmo que quem vendeu não
  // trabalhe mais aqui, igual todo CRM de mercado trata receita histórica).
  // Mas é ERRADO pros dois casos abaixo, que já filtram por
  // activeOwnerIds/activeMemberIds — a mesma lista (visibleMembers,
  // "quem está ativo e dentro do escopo de quem está vendo"), só que em
  // dois formatos (array pro `in:` do Prisma, Set pro `.has()` aqui):
  //   1. RANKING DE TIME — ninguém espera ver um ex-consultor disputando
  //      "quem converte melhor" com o time atual (dealsClosedRanking,
  //      meetingsRanking, attendanceRanking, conversionRanking,
  //      crmTimeRanking, crmChangesRanking, sellerWhatsappCards, abaixo).
  //   2. PIPELINE ABERTO — negócio ABERTO de quem já saiu não é trabalho
  //      em andamento de verdade, ninguém está cuidando dele; contar isso
  //      inflava "Funil por etapa"/"Negócios abertos" bem acima do funil de
  //      prospecção real (pedido explícito, relato ao vivo comparando com o
  //      Pipeline de verdade — ver activeOwnerIds/activeOpenOwnerFilter, já
  //      aplicado em openCount/stageValues/openByOwner lá em cima). Só
  //      ABERTO — o RESULTADO de uma decisão (ganho/perdido) já é histórico,
  //      cai na regra de cima, nunca filtra.
  // Com o filtro Situação, os rankings por pessoa mostram a situação escolhida.
  const activeMemberIds = situacao ? new Set(visibleMembers.map((m) => m.userId)) : new Set(activeOwnerIds);

  const wonByOwnerMap = new Map(wonByOwner.map((w) => [w.ownerId, w]));
  // Negócio dividido entre responsáveis (ver lib/deals/split.ts): conta pros
  // dois, cada um com a PARTE dele do valor — SÓ nos números por pessoa
  // (ranking); os totais da empresa acima continuam contando o negócio uma vez.
  const wonSplitAdjust = await wonSplitAdjustments({
    organizationId,
    scope: effectiveScope,
    filters: { ...dateWhere("closedAt"), ...dealFilter } as Prisma.DealWhereInput,
  });
  const lostByOwnerMap = new Map(lostByOwner.map((l) => [l.ownerId, l]));
  const openByOwnerMap = new Map(openByOwner.map((o) => [o.ownerId, o]));
  const ownerStats = peopleIds.map((id) => {
    const wonForOwner = wonByOwnerMap.get(id);
    const splitAdjust = wonSplitAdjust.get(id);
    const wonCountForOwner = (wonForOwner?._count ?? 0) + (splitAdjust?.count ?? 0);
    const wonValueForOwner = (wonForOwner?._sum.value ? Number(wonForOwner._sum.value) : 0) + (splitAdjust?.value ?? 0);
    const lostCountForOwner = lostByOwnerMap.get(id)?._count ?? 0;
    const openCountForOwner = openByOwnerMap.get(id)?._count ?? 0;
    // Denominador da conversão = TUDO que a pessoa está/esteve com a mão —
    // aberto (agora, nunca do período — mesmo raciocínio de "pipeline em
    // aberto continua sempre 'agora'" usado no resto do relatório) + ganho e
    // perdido do período. De propósito NÃO é só ganho+perdido: isso fazia um
    // consultor com pouquíssimos negócios DECIDIDOS (o resto ainda aberto)
    // aparecer com 100% só por nunca ter marcado nada como perdido, e
    // penalizava quem tem a higiene de marcar perda de verdade — a taxa
    // precisa refletir conversão em VENDA sobre o que a pessoa de fato
    // carrega, não um placar de "ganhos entre decisões".
    const dealsHandledForOwner = wonCountForOwner + lostCountForOwner + openCountForOwner;
    const activity = activityByUser.get(id) ?? { activeSeconds: 0, changeCount: 0, activeDayCount: 0 };
    const meetingVisit =
      meetingVisitByUser.get(id) ??
      { meetingCount: 0, visitCount: 0, attendedCount: 0, meetingAttendedCount: 0, visitAttendedCount: 0, noShowCount: 0, rescheduledCount: 0 };
    // Denominador da taxa = só resultados finais (compareceu ou no-show) —
    // RESCHEDULED fica de fora (ver comentário em meetingVisitByUser acima).
    const attendanceResolved = meetingVisit.attendedCount + meetingVisit.noShowCount;
    const funnelActivity = funnelActivityByUser.get(id) ?? { callCount: 0, proposalCount: 0, whatsappCount: 0 };
    const completedTasksByType = completedTasksByUser.get(id) ?? new Map<string, number>();
    const completedTaskCount = Array.from(completedTasksByType.values()).reduce((sum, count) => sum + count, 0);
    return {
      id,
      name: personName(id),
      photoUrl: personPhoto(id),
      wonCount: wonCountForOwner,
      wonValue: wonValueForOwner,
      wonSplitCount: splitAdjust?.splitCount ?? 0,
      wonSplitValue: splitAdjust?.splitValue ?? 0,
      lostCount: lostCountForOwner,
      dealsHandled: dealsHandledForOwner,
      conversionRate: dealsHandledForOwner > 0 ? Math.round((wonCountForOwner / dealsHandledForOwner) * 100) : null,
      meetingCount: meetingVisit.meetingCount,
      visitCount: meetingVisit.visitCount,
      meetingsAndVisitsCount: meetingVisit.meetingCount + meetingVisit.visitCount,
      attendedCount: meetingVisit.attendedCount,
      meetingAttendedCount: meetingVisit.meetingAttendedCount,
      visitAttendedCount: meetingVisit.visitAttendedCount,
      noShowCount: meetingVisit.noShowCount,
      rescheduledCount: meetingVisit.rescheduledCount,
      attendanceRate: attendanceResolved > 0 ? Math.round((meetingVisit.attendedCount / attendanceResolved) * 100) : null,
      callCount: funnelActivity.callCount,
      proposalCount: funnelActivity.proposalCount,
      whatsappCount: funnelActivity.whatsappCount,
      funnelActivityCount: funnelActivity.callCount + funnelActivity.proposalCount + funnelActivity.whatsappCount,
      completedTaskCount,
      completedTasksByType,
      activeSeconds: activity.activeSeconds,
      changeCount: activity.changeCount,
      activeDayCount: activity.activeDayCount,
      avgSecondsPerActiveDay:
        activity.activeDayCount > 0 ? Math.round(activity.activeSeconds / activity.activeDayCount) : 0,
    };
  });

  // Sem slice(0, 8) de propósito — os 4 cards de "Ranking do time" mostram o
  // time inteiro (rola dentro do card, ver page.tsx), não só o top 8.
  // Ranqueado por VALOR ganho, não por quantidade de negócio — fechar 2
  // negócios grandes pesa mais pro resultado do que fechar 10 pequenos, e
  // é isso que esse card precisa destacar primeiro (valor em negrito,
  // contagem só como contexto embaixo — antes era o contrário).
  const dealsClosedRanking: LeaderboardEntry[] = ownerStats
    .filter((o) => activeMemberIds.has(o.id))
    .sort((a, b) => b.wonValue - a.wonValue || b.wonCount - a.wonCount || a.name.localeCompare(b.name, "pt-BR"))
    .map((o) => ({
      id: o.id,
      name: o.name,
      photoUrl: o.photoUrl,
      primaryValue: formatCurrency(o.wonValue),
      details: [
        { label: "Negócios", value: o.wonCount },
        ...(o.wonSplitCount > 0
          ? [
              { label: "Divididos", value: o.wonSplitCount },
              { label: "Parte nos divididos", value: formatCurrency(o.wonSplitValue) },
            ]
          : []),
      ],
    }));

  // Concentração de faturamento no TOP vendedor — risco de dependência de uma
  // pessoa só: se ela sair, ficar de licença ou só tirar férias, a empresa
  // perde essa fatia inteira da receita de um mês só. Reaproveita o mesmo
  // ownerStats/wonTotalValue já calculados (dealsClosedRanking já é essa
  // mesma lista ordenada por wonValue, só que com o valor já formatado em
  // string — refaz o filtro/sort aqui em vez de tentar reaproveitar o
  // resultado formatado). Só faz sentido com 2+ vendedores ativos com venda
  // no período — com 1 só, seria sempre "100%", óbvio demais pra virar
  // destaque.
  const activeSellersWithSales = ownerStats
    .filter((o) => activeMemberIds.has(o.id) && o.wonValue > 0)
    .sort((a, b) => b.wonValue - a.wonValue);
  const topSellerRevenueShare =
    activeSellersWithSales.length > 1 && wonTotalValue > 0
      ? {
          name: activeSellersWithSales[0].name,
          pct: Math.round((activeSellersWithSales[0].wonValue / wonTotalValue) * 100),
        }
      : null;

  // Pedido explícito: "quem fez mais videochamadas" tem que contar só quem o
  // cliente de fato COMPARECEU (attendedCount) — remarcada não é videochamada
  // realizada (só uma tentativa que virou outro dia, com Task própria pra
  // aquele novo dia — ver app/api/tasks/[id]/route.ts) e no-show muito menos.
  // Antes ordenava por meetingsAndVisitsCount (tudo que foi AGENDADO, sem
  // olhar o resultado) — um consultor cheio de videochamada marcada mas que não
  // comparece/remarca sempre aparecia como "o que mais fez videochamada", o
  // oposto do que o número deveria significar. secondaryValue agora mostra
  // as 3 categorias separadas (agendadas no total / no-show / remarcadas)
  // de propósito — pra dar pra ver ONDE está o problema de um consultor com
  // poucas realizadas (agenda muito mas não vai? falta comparecimento do
  // lead? fica remarcando?), não só o número final sem contexto.
  //
  // Pedido explícito (2026-09): detalhar o "N videochamadas/visitas" — agora abre
  // em quantas foram videochamada (online) e quantas foram visita (presencial)
  // DENTRE as que de fato aconteceram, não o agendado bruto (meetingCount/
  // visitCount em ownerStats contam tudo, inclusive no-show/remarcada — não
  // servem pra esse detalhamento).
  const meetingsRanking: LeaderboardEntry[] = ownerStats
    .filter((o) => activeMemberIds.has(o.id) && o.attendedCount > 0)
    .sort((a, b) => b.attendedCount - a.attendedCount)
    .map((o) => {
      const details = [
        { label: "Visitas", value: o.visitAttendedCount },
        { label: "Videochamadas", value: o.meetingAttendedCount },
        ...(o.meetingsAndVisitsCount > o.attendedCount ? [{ label: "Agendados", value: o.meetingsAndVisitsCount }] : []),
        ...(o.noShowCount > 0 ? [{ label: "Não compareceu", value: o.noShowCount }] : []),
        ...(o.rescheduledCount > 0 ? [{ label: "Remarcados", value: o.rescheduledCount }] : []),
      ];

      return {
        id: o.id,
        name: o.name,
        photoUrl: o.photoUrl,
        // "encontro(s)" (não "videochamada(s)/visita(s)" por extenso) — esse texto é o
        // valor GRANDE/negrito do card (ver components/leaderboard.tsx), e o nome
        // completo dos dois tipos é comprido demais pra caber num card estreito sem
        // quebrar no meio da palavra (pedido explícito do usuário); a abertura por
        // tipo já vem logo abaixo, em details — nenhuma informação se perde.
        primaryValue: `${o.attendedCount.toLocaleString("pt-BR")} ${o.attendedCount === 1 ? "encontro" : "encontros"}`,
        details,
      };
    });

  // "Quem movimentou mais o funil" (pedido explícito) — soma ligação +
  // proposta + WhatsApp registrados (ver funnelActivityByUser acima). Sem
  // "resultado" pra separar, diferente de meetingsRanking — cada um desses
  // 3 tipos já É a ação em si (aconteceu ou não existiria a Activity), não
  // um agendamento que pode falhar.
  const funnelActivityRanking: LeaderboardEntry[] = ownerStats
    .filter((o) => activeMemberIds.has(o.id) && o.funnelActivityCount > 0)
    .sort((a, b) => b.funnelActivityCount - a.funnelActivityCount)
    .map((o) => {
      return {
        id: o.id,
        name: o.name,
        photoUrl: o.photoUrl,
        primaryValue: `${o.funnelActivityCount.toLocaleString("pt-BR")} ${o.funnelActivityCount === 1 ? "ação" : "ações"}`,
        details: [
          ...(o.callCount > 0 ? [{ label: "Ligações", value: o.callCount }] : []),
          ...(o.proposalCount > 0 ? [{ label: "Propostas", value: o.proposalCount }] : []),
          ...(o.whatsappCount > 0 ? [{ label: "WhatsApp", value: o.whatsappCount }] : []),
        ],
      };
    });

  const taskTypeLabels: Record<string, string> = {
    CALL: "ligação",
    WHATSAPP: "WhatsApp",
    EMAIL: "e-mail",
    VIDEO_CALL: "videochamada",
    VISIT: "visita",
    PROPOSAL: "proposta",
    NOTE: "nota",
    OTHER: "outro",
  };

  // Todas as TaskType entram aqui. Usa completedAt (e não createdAt) para
  // medir trabalho efetivamente realizado dentro do período escolhido.
  const completedTasksRanking: LeaderboardEntry[] = ownerStats
    .filter((o) => activeMemberIds.has(o.id) && o.completedTaskCount > 0)
    .sort((a, b) => b.completedTaskCount - a.completedTaskCount)
    .map((o) => {
      const types = Array.from(o.completedTasksByType.entries())
        .sort(([, left], [, right]) => right - left)
        .map(([type, count]) => ({ label: taskTypeLabels[type] ?? type.toLowerCase(), value: count }));
      return {
        id: o.id,
        name: o.name,
        photoUrl: o.photoUrl,
        primaryValue: `${o.completedTaskCount.toLocaleString("pt-BR")} tarefa${o.completedTaskCount === 1 ? "" : "s"}`,
        details: types,
      };
    });

  // Taxa de comparecimento por consultor — de quem marcou videochamada/visita
  // (attendedCount + noShowCount > 0, ver ownerStats acima), quantos % de
  // fato compareceram. Ordenado pelo total de encontros RESOLVIDOS (não
  // pela taxa em si) — sem isso, um consultor com 1 videochamada e 100% de
  // comparecimento apareceria acima de outro com 40 videochamadas e 85%, o que
  // não ajuda a achar quem realmente tem volume suficiente pra a taxa
  // significar algo.
  const attendanceRanking: LeaderboardEntry[] = ownerStats
    .filter((o) => activeMemberIds.has(o.id) && o.attendedCount + o.noShowCount > 0)
    .sort((a, b) => b.attendedCount + b.noShowCount - (a.attendedCount + a.noShowCount))
    .map((o) => {
      const totalEncontros = o.attendedCount + o.noShowCount;
      return {
        id: o.id,
        name: o.name,
        photoUrl: o.photoUrl,
        primaryValue: `${o.attendanceRate}%`,
        details: [
          { label: "Compareceram", value: o.attendedCount },
          { label: "Encontros", value: totalEncontros },
          ...(o.noShowCount > 0 ? [{ label: "Ausências", value: o.noShowCount }] : []),
        ],
      };
    });

  // Mesmo total, sem quebrar por pessoa — alimenta o resumo no topo do card
  // (ver page.tsx), pra bater o olho na taxa geral do time antes de abrir o
  // detalhamento por consultor.
  const attendanceSummary = ownerStats.reduce(
    (acc, o) => ({ attended: acc.attended + o.attendedCount, noShow: acc.noShow + o.noShowCount }),
    { attended: 0, noShow: 0 },
  );
  const attendanceRateOverall =
    attendanceSummary.attended + attendanceSummary.noShow > 0
      ? Math.round((attendanceSummary.attended / (attendanceSummary.attended + attendanceSummary.noShow)) * 100)
      : null;

  // "Vendas ÷ tudo que a pessoa carrega" (aberto + ganho + perdido do
  // período, ver dealsHandled em ownerStats acima) — não "ganho ÷ decidido".
  // Só entra quem tem pelo menos 1 negócio na mão; não exige ter decidido
  // nada ainda (diferente da régua antiga).
  const conversionRanking: LeaderboardEntry[] = ownerStats
    .filter((o) => activeMemberIds.has(o.id) && o.conversionRate !== null)
    .sort((a, b) => (b.conversionRate ?? 0) - (a.conversionRate ?? 0) || b.wonCount - a.wonCount)
    .map((o) => ({
      id: o.id,
      name: o.name,
      photoUrl: o.photoUrl,
      primaryValue: `${o.conversionRate}%`,
      details: [{ label: "Vendas", value: o.wonCount }, { label: "Negócios", value: o.dealsHandled }],
    }));

  // ─── Propostas (módulo Proposal) ───────────────────────────────────────
  // Uma linha por (quem enviou × estado atual) vira contadores por pessoa.
  // "pending" = ainda SENT (enviada, cliente não respondeu) — nunca precisou
  // de um estado PENDING próprio (ver Proposal.sentAt no schema). GENERATED/
  // DRAFT nunca aparecem aqui: só existe sentAt a partir de SENT.
  type ProposalStats = { sent: number; accepted: number; declined: number; superseded: number; cancelled: number; pending: number };
  const emptyProposalStats = (): ProposalStats => ({ sent: 0, accepted: 0, declined: 0, superseded: 0, cancelled: 0, pending: 0 });
  const proposalStatsByUser = new Map<string, ProposalStats>();
  for (const row of proposalsBySenderStatus) {
    if (!row.sentById) continue;
    const prev = proposalStatsByUser.get(row.sentById) ?? emptyProposalStats();
    prev.sent += row._count;
    if (row.status === "ACCEPTED") prev.accepted += row._count;
    else if (row.status === "DECLINED") prev.declined += row._count;
    else if (row.status === "SUPERSEDED") prev.superseded += row._count;
    else if (row.status === "CANCELLED") prev.cancelled += row._count;
    else if (row.status === "SENT") prev.pending += row._count;
    proposalStatsByUser.set(row.sentById, prev);
  }

  // Só time ATUAL (activeMemberIds) nos rankings de pessoa — mesmo critério
  // de todos os outros rankings deste relatório (ver o comentário longo acima
  // de activeMemberIds). O resumo geral usa o mesmo recorte pra bater com a
  // soma das linhas.
  const proposalRows = Array.from(proposalStatsByUser.entries())
    .filter(([id]) => activeMemberIds.has(id))
    .map(([id, stats]) => ({
      id,
      name: personName(id),
      photoUrl: personPhoto(id),
      ...stats,
      rate: stats.sent > 0 ? Math.round((stats.accepted / stats.sent) * 100) : 0,
    }));

  // Detalhe = TODOS os desfechos (não só "aceitas"), sem esconder o que não
  // deu certo nem o que ainda está esperando — a porcentagem sozinha engana
  // (1 aceita de 1 enviada = 100% "ganha" de 21 de 30 = 70%), e "pendente"
  // parada pra sempre em SENT é o jeito mais fácil de inflar a taxa
  // marcando só as que deram certo.
  // Ordenado por VOLUME enviado, não por taxa — mesmo raciocínio de
  // attendanceRanking acima.
  const proposalsSentRanking: LeaderboardEntry[] = proposalRows
    .filter((r) => r.sent > 0)
    .sort((a, b) => b.sent - a.sent || b.accepted - a.accepted)
    .map((r) => ({
      id: r.id,
      name: r.name,
      photoUrl: r.photoUrl,
      primaryValue: `${r.sent.toLocaleString("pt-BR")} ${r.sent === 1 ? "enviada" : "enviadas"}`,
      details: [
        ...(r.accepted > 0 ? [{ label: "Aceitas", value: r.accepted }] : []),
        ...(r.pending > 0 ? [{ label: "Pendentes", value: r.pending }] : []),
        ...(r.declined > 0 ? [{ label: "Recusadas", value: r.declined }] : []),
        ...(r.superseded > 0 ? [{ label: "Refeitas", value: r.superseded }] : []),
        ...(r.cancelled > 0 ? [{ label: "Canceladas", value: r.cancelled }] : []),
      ],
    }));

  // Conversão: aceitas ÷ enviadas (definição escolhida pelo dono — cada
  // PROPOSTA conta, então refazer 3 vezes até acertar pesa contra, e é isso
  // mesmo que a métrica mede). Amostra pequena não pode liderar o ranking:
  // 1 aceita de 1 enviada = 100% ficaria acima de 21 de 30 (70%), que é
  // muito mais informação. Quem tem menos de MIN_PROPOSALS_FOR_RATE enviadas
  // ainda aparece, mas DEPOIS de quem tem amostra suficiente, com o aviso.
  const MIN_PROPOSALS_FOR_RATE = 3;
  const proposalsConversionRanking: LeaderboardEntry[] = proposalRows
    .filter((r) => r.sent > 0)
    .sort((a, b) => {
      const aEnough = a.sent >= MIN_PROPOSALS_FOR_RATE ? 1 : 0;
      const bEnough = b.sent >= MIN_PROPOSALS_FOR_RATE ? 1 : 0;
      return bEnough - aEnough || b.rate - a.rate || b.sent - a.sent;
    })
    .map((r) => ({
      id: r.id,
      name: r.name,
      photoUrl: r.photoUrl,
      primaryValue: `${r.rate}%`,
      details: [
        { label: "Aceitas", value: r.accepted },
        { label: "Enviadas", value: r.sent },
        ...(r.pending > 0 ? [{ label: "Pendentes", value: r.pending }] : []),
      ],
      secondaryValue: r.sent < MIN_PROPOSALS_FOR_RATE ? "Amostra pequena" : undefined,
    }));

  const proposalsSummary = proposalRows.reduce((acc, r) => {
    acc.sent += r.sent;
    acc.accepted += r.accepted;
    acc.declined += r.declined;
    acc.superseded += r.superseded;
    acc.cancelled += r.cancelled;
    acc.pending += r.pending;
    return acc;
  }, emptyProposalStats());
  const proposalsConversionRate = proposalsSummary.sent > 0 ? Math.round((proposalsSummary.accepted / proposalsSummary.sent) * 100) : null;

  const crmTimeRanking: LeaderboardEntry[] = ownerStats
    .filter((o) => activeMemberIds.has(o.id) && o.activeSeconds > 0)
    .sort((a, b) => b.activeSeconds - a.activeSeconds)
    .slice(0, 8)
    .map((o) => ({
      id: o.id,
      name: o.name,
      photoUrl: o.photoUrl,
      primaryValue: formatDuration(o.activeSeconds * 1000),
      barValue: o.activeSeconds,
      secondaryValue: `Média ${formatDuration(o.avgSecondsPerActiveDay * 1000)}/dia`,
    }));

  const crmChangesRanking: LeaderboardEntry[] = ownerStats
    .filter((o) => activeMemberIds.has(o.id) && o.changeCount > 0)
    .sort((a, b) => b.changeCount - a.changeCount)
    .slice(0, 8)
    .map((o) => ({
      id: o.id,
      name: o.name,
      photoUrl: o.photoUrl,
      barValue: o.changeCount,
      primaryValue: `${o.changeCount} alteraç${o.changeCount === 1 ? "ão" : "ões"}`,
      secondaryValue: `${o.activeDayCount} dia${o.activeDayCount === 1 ? "" : "s"} ativo${o.activeDayCount === 1 ? "" : "s"}`,
    }));

  // Listagem completa (não só o top 8 dos rankings acima) de quem está de
  // fato cadastrado na organização — só membros ativos, mesmo os sem
  // nenhuma atividade no período aparecem aqui (o card fica recolhido por
  // padrão, ver team-activity-list.tsx).
  const lastActiveAtByUser = new Map(visibleMembers.map((m) => [m.userId, m.lastActiveAt]));
  const teamActivityList = showTeamActivity
    ? ownerStats
        .filter((o) => lastActiveAtByUser.has(o.id))
        .map((o) => {
          const lastActiveAt = lastActiveAtByUser.get(o.id) ?? null;
          return {
            id: o.id,
            name: o.name,
            photoUrl: o.photoUrl,
            online: lastActiveAt ? Date.now() - lastActiveAt.getTime() < ONLINE_THRESHOLD_MS : false,
            lastActiveAt,
            avgSecondsPerActiveDay: o.avgSecondsPerActiveDay,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"))
    : [];

  const teamGroups = new Map<string, { name: string; memberIds: string[] }>();
  for (const m of showTeamRanking ? visibleMembers : []) {
    if (!m.teamId || !m.team) continue;
    if (!teamGroups.has(m.teamId)) teamGroups.set(m.teamId, { name: m.team.name, memberIds: [] });
    teamGroups.get(m.teamId)!.memberIds.push(m.userId);
  }
  const teamRanking: LeaderboardEntry[] = Array.from(teamGroups.entries())
    .map(([id, team]) => {
      const members = ownerStats.filter((o) => team.memberIds.includes(o.id));
      return {
        id,
        name: team.name,
        wonCount: members.reduce((sum, o) => sum + o.wonCount, 0),
        wonValue: members.reduce((sum, o) => sum + o.wonValue, 0),
      };
    })
    .sort((a, b) => b.wonCount - a.wonCount || b.wonValue - a.wonValue)
    .map((t) => ({
      id: t.id,
      name: t.name,
      primaryValue: `${t.wonCount.toLocaleString("pt-BR")} negócio${t.wonCount === 1 ? "" : "s"}`,
      details: [{ label: "Valor ganho", value: formatCurrency(t.wonValue) }],
    }));

  // Série de "Evolução do valor ganho", sempre por dia — é o que alimenta o
  // drill-down do gráfico (DrillableTrendChart): mês → semana → dia, tudo
  // reagregado no navegador a partir desses mesmos dias, sem round-trip
  // nenhum ao servidor por nível de zoom (ver componente). wonDealsForTrend
  // já é a mesma consulta (linha por negócio, não pré-agregada), então isso
  // não é uma query a mais, só um segundo agrupamento em cima dela.
  const trendRows = [
    ...wonDealsForTrend,
    ...(loadSummary || loadFunnel ? splitInPipeline.filter((d) => inWindow(d.closedAt, trendQueryStart, trendQueryEnd)) : []),
  ];
  const revenueTrendDailyBuckets = buildDailyBuckets(trendStart, trendEnd);
  for (const deal of trendRows) {
    if (!deal.closedAt) continue;
    const parts = getBrazilParts(deal.closedAt);
    const bucket = findBucket(revenueTrendDailyBuckets, true, parts);
    if (bucket) bucket.value += deal.value ? Number(deal.value) : 0;
  }
  const revenueTrendDaily = revenueTrendDailyBuckets.map((b) => ({ year: b.year, month: b.month, day: b.day!, value: b.value }));

  // Série acumulada do ano (Jan → mês atual) reaproveitando a mesma consulta wonDealsForTrend.
  const revenueTrendYtdBuckets = loadFunnel ? buildDailyBuckets(ytdStart, ytdEnd) : [];
  if (loadFunnel) {
    for (const deal of trendRows) {
      if (!deal.closedAt) continue;
      const parts = getBrazilParts(deal.closedAt);
      const bucket = findBucket(revenueTrendYtdBuckets, true, parts);
      if (bucket) bucket.value += deal.value ? Number(deal.value) : 0;
    }
  }
  const revenueTrendYtdDaily = revenueTrendYtdBuckets.map((b) => ({ year: b.year, month: b.month, day: b.day!, value: b.value }));

  const statusSlices = [
    { label: "Ganhos", value: wonCount, color: "#059669" },
    { label: "Perdidos", value: lostCount, color: "#dc2626" },
    { label: "Em aberto", value: openCount, color: "#a3a3a3" },
  ];

  const reasonIds = lostByReason.map((l) => l.lossReasonId).filter((id): id is string => !!id);

  // ─── SQL das 3 consultas independentes logo abaixo (motivos de perda,
  // negócio por cargo, threads de negócio) — só monta os fragmentos aqui,
  // sem `await` nenhum ainda, pra dar pra disparar as 3 juntas num
  // Promise.all só (ver logo abaixo). Nenhuma depende do resultado de outra.
  //
  // Negócios decididos por cargo do contato — Prisma não agrupa por campo de
  // relação (contact.jobTitle não é coluna de Deal), então antes isso
  // buscava TODO negócio decidido (WON+LOST) da organização inteira pra
  // agrupar na mão em JS. Numa organização com histórico migrado (dezenas de
  // milhares de negócios já decididos), isso significava trazer todas essas
  // linhas pro Node toda vez que o filtro de data está em "Tudo" (ver
  // `isAllTime` acima — não é mais o padrão de quem nunca escolheu nada,
  // mas continua escolhível de propósito). Reescrito como agregação SQL
  // (GROUP BY já em Postgres) — só os poucos grupos por cargo trafegam de
  // volta, não uma linha por negócio. Precisa de `prismaRaw.$transaction` + `setTenantOnTx`
  // porque `$queryRaw` não passa pela extensão de RLS de lib/prisma.ts (que
  // só intercepta operações de modelo, não consultas cruas) — sem isso a
  // policy de RLS (FORCE ROW LEVEL SECURITY) bloquearia tudo em silêncio.
  // Validado bit-a-bit contra o resultado da versão antiga (agrupamento em
  // JS) antes de substituir, com e sem filtro de responsável/período.
  const ownerFilterSql =
    effectiveScope.type === "owners"
      ? effectiveScope.ownerIds.length > 0
        ? Prisma.sql`AND d."ownerId" IN (${Prisma.join(effectiveScope.ownerIds)})`
        : Prisma.sql`AND false`
      : Prisma.empty;
  const pipelineFilterSql = pipelineFilter.pipelineId ? Prisma.sql`AND d."pipelineId" = ${pipelineFilter.pipelineId}` : Prisma.empty;
  // Mesma regra do dealTagWhere, em SQL: o contato (já ligado como `c` na consulta por cargo) tem alguma das tags.
  const tagFilterSql = tags.length > 0 ? Prisma.sql`AND c.tags && ARRAY[${Prisma.join(tags)}]::text[]` : Prisma.empty;

  // WhatsApp dos negócios: threads de contato que já viraram negócio (aberto,
  // ganho ou perdido) — precisa do resultado ANTES do bloco "Geral" mais
  // abaixo, que usa dealThreadIds pra excluir essas threads da contagem
  // geral (mas não precisa esperar reasonsList/jobTitleAgg pra ser disparada).
  //
  // Antes: uma consulta buscava TODO contactId distinto entre os negócios da
  // organização (até ~113 mil linhas numa organização com histórico
  // migrado) só pra devolver essa lista pro Node, que então mandava ela de
  // volta como um IN(...) gigante pra achar as threads — o próprio ida-e-
  // volta de ~113 mil ids já custava perto de 1s antes de sequer olhar pra
  // WhatsAppThread. Reescrito como EXISTS direto no SQL (o "está vinculado a
  // um negócio no escopo" nunca precisa sair do Postgres) — validado contra
  // a versão antiga com dados sintéticos (revertidos, nunca persistidos)
  // cobrindo escopo "all", escopo por dono (via Deal.ownerId) e o escopo
  // separado de whatsappScopeWhere (via WhatsAppInstance.userId), inclusive
  // o caso em que os dois escopos apontam pra donos DIFERENTES (a thread só
  // deve aparecer quando as duas condições batem, nunca só uma).
  const dealOwnerFilterSql =
    effectiveScope.type === "owners"
      ? effectiveScope.ownerIds.length > 0
        ? Prisma.sql`AND d."ownerId" IN (${Prisma.join(effectiveScope.ownerIds)})`
        : Prisma.sql`AND false`
      : Prisma.empty;
  const instanceOwnerFilterSql =
    effectiveScope.type === "owners"
      ? effectiveScope.ownerIds.length > 0
        ? Prisma.sql`AND EXISTS (SELECT 1 FROM "WhatsAppInstance" i WHERE i.id = t."instanceId" AND i."kind" = 'PERSONAL' AND i."userId" IN (${Prisma.join(effectiveScope.ownerIds)}))`
        : Prisma.sql`AND false`
      : Prisma.empty;

  // As 3 rodam juntas (Promise.all), não uma depois da outra — nenhuma
  // depende do resultado de outra (só de organizationId/escopo/período, já
  // calculados acima). Cada `prismaRaw.$transaction` é curto (só um SELECT
  // lá dentro) e usa conexão própria do pool, então correm em paralelo sem
  // conflito nenhum. Antes eram 3 idas-e-voltas sequenciais ao Postgres
  // (cada uma com o próprio custo de round-trip, ver comentário em
  // lib/deals/list-query.ts sobre o preço de cada transação de RLS) — juntar
  // num Promise.all corta esse tempo pro maior dos três, não a soma deles.
  const [reasonsList, jobTitleAgg, sourceAgg, dealThreads] = await Promise.all([
    (loadSummary || loadFunnel) ? prisma.lossReason.findMany({
      where: { id: { in: reasonIds } },
      select: { id: true, label: true },
    }) : Promise.resolve([]),
    loadFunnel ? prismaRaw.$transaction(async (tx) => {
      await setTenantOnTx(tx, organizationId);
      return tx.$queryRaw<{ label: string; won: number; lost: number; wonValue: Prisma.Decimal }[]>`
        SELECT
          COALESCE(NULLIF(c."jobTitle", ''), 'Sem cargo cadastrado') AS label,
          COUNT(*) FILTER (WHERE d.status = 'WON')::int AS won,
          COUNT(*) FILTER (WHERE d.status = 'LOST')::int AS lost,
          COALESCE(SUM(d.value) FILTER (WHERE d.status = 'WON'), 0) AS "wonValue"
        FROM "Deal" d
        JOIN "Contact" c ON c.id = d."contactId"
        WHERE d."organizationId" = ${organizationId}
          AND d.status IN ('WON', 'LOST')
          ${ownerFilterSql}
          ${pipelineFilterSql}
          ${tagFilterSql}
          ${rangeFrom ? Prisma.sql`AND d."closedAt" >= ${rangeFrom}` : Prisma.empty}
          ${rangeTo ? Prisma.sql`AND d."closedAt" <= ${rangeTo}` : Prisma.empty}
        GROUP BY 1
      `;
    }) : Promise.resolve([] as { label: string; won: number; lost: number; wonValue: Prisma.Decimal }[]),
    // Mesma consulta de cima, agrupando por ORIGEM do lead (Contact.source —
    // texto livre, casado contra a lista editável em configuracoes/origens)
    // em vez de cargo. Pedido do usuário (12/2026): ver de onde vêm as
    // VENDAS, não só os contatos — "algo fácil", por isso reaproveita 100%
    // do desenho do cargo acima (mesma consulta, mesmo formato de linha,
    // mesmo componente de UI — ver JobTitleRanking em page.tsx), sem
    // categoria nova nenhuma por cima da origem já existente.
    loadFunnel ? prismaRaw.$transaction(async (tx) => {
      await setTenantOnTx(tx, organizationId);
      return tx.$queryRaw<{ label: string; won: number; lost: number; wonValue: Prisma.Decimal }[]>`
        SELECT
          COALESCE(NULLIF(c."source", ''), 'Sem origem cadastrada') AS label,
          COUNT(*) FILTER (WHERE d.status = 'WON')::int AS won,
          COUNT(*) FILTER (WHERE d.status = 'LOST')::int AS lost,
          COALESCE(SUM(d.value) FILTER (WHERE d.status = 'WON'), 0) AS "wonValue"
        FROM "Deal" d
        JOIN "Contact" c ON c.id = d."contactId"
        WHERE d."organizationId" = ${organizationId}
          AND d.status IN ('WON', 'LOST')
          ${ownerFilterSql}
          ${pipelineFilterSql}
          ${tagFilterSql}
          ${rangeFrom ? Prisma.sql`AND d."closedAt" >= ${rangeFrom}` : Prisma.empty}
          ${rangeTo ? Prisma.sql`AND d."closedAt" <= ${rangeTo}` : Prisma.empty}
        GROUP BY 1
      `;
    }) : Promise.resolve([] as { label: string; won: number; lost: number; wonValue: Prisma.Decimal }[]),
    includeWhatsapp ? prismaRaw.$transaction(async (tx) => {
      await setTenantOnTx(tx, organizationId);
      return tx.$queryRaw<{ id: string; instanceId: string | null; contactId: string | null }[]>`
        SELECT t.id, t."instanceId", t."contactId"
        FROM "WhatsAppThread" t
        WHERE t."organizationId" = ${organizationId}
          AND EXISTS (
            SELECT 1 FROM "Deal" d
            WHERE d."contactId" = t."contactId" AND d."organizationId" = ${organizationId} ${dealOwnerFilterSql}
          )
          ${instanceOwnerFilterSql}
      `;
    }) : Promise.resolve([] as { id: string; instanceId: string | null; contactId: string | null }[]),
  ]);

  // Contagem do MESMO motivo no período de comparação, por lossReasonId —
  // só precisa da contagem (não do rótulo): a barra de cada motivo já vem
  // do período ATUAL (lossBreakdown abaixo é sempre "motivos usados agora");
  // um motivo que só apareceu no período de comparação e não no atual não
  // ganha barra nova, só não tem com o que comparar (mesmo raciocínio de
  // creditTypeBreakdown acima — 0/ausente vira null, sem badge inventado).
  const compareLossByReasonId = new Map(compareLostByReason.map((l) => [l.lossReasonId, l._count]));
  const lossBreakdown = lostByReason
    .map((l) => ({
      id: l.lossReasonId ?? "none",
      label: reasonsList.find((r) => r.id === l.lossReasonId)?.label ?? "Sem motivo",
      count: l._count,
      compareCount: comparePeriod ? (compareLossByReasonId.get(l.lossReasonId) ?? 0) : null,
    }))
    .sort((a, b) => b.count - a.count);
  const maxLossCount = Math.max(1, ...lossBreakdown.map((l) => l.count));

  const jobTitleTotals = new Map(jobTitleAgg.map((row) => [row.label, { ...row, wonValue: Number(row.wonValue) }]));
  for (const d of loadFunnel ? splitInPeriod : []) {
    const label = d.jobTitle || "Sem cargo cadastrado";
    const row = jobTitleTotals.get(label) ?? { label, won: 0, lost: 0, wonValue: 0 };
    jobTitleTotals.set(label, { ...row, won: row.won + d.count, wonValue: row.wonValue + d.value });
  }
  const jobTitleBreakdown = Array.from(jobTitleTotals.values())
    .map((row) => ({
      label: row.label,
      won: row.won,
      lost: row.lost,
      wonValue: row.wonValue,
      winRate: row.won + row.lost > 0 ? Math.round((row.won / (row.won + row.lost)) * 100) : 0,
    }))
    .sort((a, b) => b.won + b.lost - (a.won + a.lost));

  // Mesma montagem de jobTitleBreakdown acima, por origem do lead.
  const sourceTotals = new Map(sourceAgg.map((row) => [row.label, { ...row, wonValue: Number(row.wonValue) }]));
  for (const d of loadFunnel ? splitInPeriod : []) {
    const label = d.source || "Sem origem cadastrada";
    const row = sourceTotals.get(label) ?? { label, won: 0, lost: 0, wonValue: 0 };
    sourceTotals.set(label, { ...row, won: row.won + d.count, wonValue: row.wonValue + d.value });
  }
  const sourceBreakdown = Array.from(sourceTotals.values())
    .map((row) => ({
      label: row.label,
      won: row.won,
      lost: row.lost,
      wonValue: row.wonValue,
      winRate: row.won + row.lost > 0 ? Math.round((row.won / (row.won + row.lost)) * 100) : 0,
    }))
    .sort((a, b) => b.won + b.lost - (a.won + a.lost));

  // ─── WhatsApp: enviadas, responderam e conversão por vendedor ──────────
  // "Geral" nunca conta mensagem de disparo de lista fria (campaignId
  // setado por lib/campaigns/engine.ts) nem mensagem de thread já vinculada a
  // negócio (essa vira "Conversas de negócio"/"Prospecção manual" abaixo) —
  // sem essas exclusões, a mesma mensagem aparecia contada em mais de uma
  // categoria ao mesmo tempo.
  const dealThreadIds = dealThreads.map((t) => t.id);
  const dealThreadIdSet = new Set(dealThreadIds);

  // These branches are independent from the WhatsApp summary assembled
  // below. Start them now so message history and monthly-goal I/O overlap
  // the remaining report queries instead of adding two more serial stages.
  const dealMessagesPromise = dealThreadIds.length
    ? Promise.all([
        prisma.whatsAppMessage.findMany({
          where: { organizationId, threadId: { in: dealThreadIds }, ...dateWhere("createdAt") },
          select: { threadId: true, instanceId: true, direction: true, createdAt: true },
          orderBy: { createdAt: "asc" },
        }),
      ]).then(([messages]) => messages)
    : Promise.resolve([]);
  const nowParts = getBrazilParts(new Date());
  const currentMonthStart = brazilStartOfMonth();
  const currentMonthLabel = currentMonthStart.toLocaleDateString("pt-BR", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const monthlyGoalAndTeamPromise = loadSummary
    ? Promise.all([
        prisma.monthlyGoal.findUnique({
          where: { organizationId_year_month: { organizationId, year: nowParts.year, month: nowParts.month + 1 } },
        }),
        getGoalTeamSnapshot(organizationId),
      ])
    : Promise.resolve([null, { excludedOwnerIds: [] as string[], activeSellerCount: 0 }] as const);

  // Prospecção manual: a mensagem de ABERTURA (a 1ª de toda a thread, sem
  // limite de período — precisa saber quem falou primeiro na história toda,
  // não só dentro do filtro de data) foi mandada pelo vendedor, não pelo
  // lead, numa thread que hoje tem negócio — abordagem fria feita na mão,
  // fora do motor de Campanhas. Só a mensagem de abertura conta aqui; o
  // resto da conversa (depois que o lead responde) é "Conversas de negócio".
  const dealThreadFirstMessages = dealThreadIds.length
    ? await prisma.whatsAppMessage.findMany({
        where: { organizationId, threadId: { in: dealThreadIds } },
        orderBy: { createdAt: "asc" },
        distinct: ["threadId"],
        select: { threadId: true, instanceId: true, direction: true, campaignId: true, createdAt: true },
      })
    : [];
  const inRange = (d: Date) => (!rangeFrom || d >= rangeFrom) && (!rangeTo || d <= rangeTo);
  const manualProspectOpeners = dealThreadFirstMessages.filter(
    (m) => m.direction === "OUTBOUND" && !m.campaignId && inRange(m.createdAt),
  );
  const manualOpenerThreadIds = manualProspectOpeners.map((m) => m.threadId);
  const manualOpenerRepliesPromise = manualOpenerThreadIds.length
    ? Promise.all([
        prisma.whatsAppMessage.findMany({
          where: { organizationId, threadId: { in: manualOpenerThreadIds }, direction: "INBOUND" },
          select: { threadId: true },
          distinct: ["threadId"],
        }),
      ]).then(([messages]) => messages)
    : Promise.resolve([]);

  const loadWhatsappData = () => Promise.all([
    prisma.whatsAppInstance.findMany({
      where: {
        organizationId,
        kind: "PERSONAL",
        personalOwnerId: { not: null, ...(effectiveScope.type === "owners" ? { in: effectiveScope.ownerIds } : {}) },
      },
      include: { personalOwner: { select: { id: true, name: true } } },
    }),
    prisma.whatsAppMessage.groupBy({
      by: ["instanceId"],
      where: {
        organizationId,
        direction: "OUTBOUND",
        campaignId: null,
        threadId: { notIn: dealThreadIds },
        ...whatsappScopeWhere(effectiveScope),
        ...dateWhere("createdAt"),
      },
      _count: true,
    }),
    // Amplo de propósito (inclui thread de negócio) — alimenta "conversão em
    // venda", que precisa olhar todo contato abordado organicamente, não só
    // quem caiu no balde "Geral". A contagem de "enviadas" exibida usa
    // sentByInstance (acima), que já exclui thread de negócio.
    prisma.whatsAppMessage.groupBy({
      by: ["instanceId", "threadId"],
      where: {
        organizationId,
        direction: "OUTBOUND",
        campaignId: null,
        ...whatsappScopeWhere(effectiveScope),
        ...dateWhere("createdAt"),
      },
    }),
    // Prospecção fria: listas importadas + disparo em massa (Campanhas) — cada
    // linha SENT é um lead que só existe na conversa porque o vendedor mandou
    // a primeira mensagem (o oposto de um lead orgânico que chamou primeiro).
    //
    // Escopo por dono corrigido aqui: filtrar por `campaign.instance.userId`
    // (a instância "principal" da campanha) é errado pra campanha
    // PIPELINE_BULK (envio em massa do Pipeline) — cada destinatário pode ter
    // sido mandado pela instância do PRÓPRIO dono do negócio, diferente da
    // "principal" (mesmo raciocínio já aplicado corretamente logo abaixo, em
    // possibleColdDealsByInstance, via WhatsAppThread.instanceId — aqui não dá
    // pra usar a thread porque queremos incluir quem ainda nem tem thread
    // (id null), então resolve pelo mesmo critério `instanceId ??
    // campaign.instanceId` usado no motor de campanhas, lib/campaigns/
    // engine.ts). Sem isso, filtrar por equipe/pessoa incluía/excluía
    // destinatário errado, e campaignStatsByInstance (mais abaixo) atribuía
    // "enviadas"/"resposta" de Prospecção fria pro vendedor errado.
    prisma.campaignRecipient.findMany({
      where: {
        campaign: { organizationId },
        status: "SENT",
        ...dateWhere("sentAt"),
        ...(effectiveScope.type === "owners"
          ? {
              OR: [
                {
                  instanceId: null,
                  campaign: { instance: { kind: "PERSONAL", personalOwnerId: { in: effectiveScope.ownerIds } } },
                },
                {
                  instanceId: { not: null },
                  instance: { kind: "PERSONAL", personalOwnerId: { in: effectiveScope.ownerIds } },
                },
              ],
            }
          : {}),
      },
      select: {
        repliedAt: true,
        scriptId: true,
        scriptVersion: true,
        threadId: true,
        instanceId: true,
        campaign: { select: { instanceId: true } },
        contact: { select: { jobTitle: true } },
      },
    }),
  ]);
  const emptyWhatsappData: Awaited<ReturnType<typeof loadWhatsappData>> = [[], [], [], []];
  const [whatsappInstancesRaw, sentByInstance, organicOutboundPairs, campaignRecipients] = includeWhatsapp
    ? await loadWhatsappData()
    : emptyWhatsappData;
  const manualOpenerReplies = await manualOpenerRepliesPromise;
  const manualOpenerRepliedSet = new Set(manualOpenerReplies.map((m) => m.threadId));
  const manualProspectByInstance = new Map<string, { sent: number; replied: number }>();
  for (const m of manualProspectOpeners) {
    if (m.instanceId) {
      if (!manualProspectByInstance.has(m.instanceId)) manualProspectByInstance.set(m.instanceId, { sent: 0, replied: 0 });
      const stat = manualProspectByInstance.get(m.instanceId)!;
      stat.sent += 1;
      if (m.threadId && manualOpenerRepliedSet.has(m.threadId)) stat.replied += 1;
    }
  }
  const outboundPairs = organicOutboundPairs;

  // Instabilidade de instância (risco de banimento) — recentDisconnectCount/
  // riskWindowStartedAt já são calculados e usados pra pausar campanha
  // automaticamente (ver lib/whatsapp/health-check.ts); aqui só EXPÕE esse
  // sinal que já existe, cruzado com quanto a instância disparou de campanha
  // na mesma janela de risco. Não é filtrado pelo período do relatório de
  // propósito — é "estado de risco agora", igual ao badge Conectado/
  // Desconectado dos cards acima, não uma métrica histórica do intervalo
  // escolhido.
  const whatsappInstances = whatsappInstancesRaw.filter(
    (instance): instance is typeof instance & {
      personalOwnerId: string;
      personalOwner: { id: string; name: string };
    } => Boolean(instance.personalOwnerId && instance.personalOwner),
  );
  const instanceIds = whatsappInstances.map((i) => i.id);
  const riskWindowStart = new Date(new Date().getTime() - RISK_WINDOW_MS);
  const [pausedCampaignCounts, recentCampaignSentCounts] = instanceIds.length
    ? await Promise.all([
        prisma.campaign.groupBy({
          by: ["instanceId"],
          where: { organizationId, instanceId: { in: instanceIds }, status: "PAUSED" },
          _count: true,
        }),
        prisma.whatsAppMessage.groupBy({
          by: ["instanceId"],
          where: {
            organizationId,
            instanceId: { in: instanceIds },
            direction: "OUTBOUND",
            campaignId: { not: null },
            createdAt: { gte: riskWindowStart },
          },
          _count: true,
        }),
      ])
    : [[], []];
  const pausedCampaignsByInstance = new Map(pausedCampaignCounts.map((c) => [c.instanceId, c._count]));
  const recentCampaignSentByInstance = new Map(recentCampaignSentCounts.map((c) => [c.instanceId, c._count]));
  // Contagem simples de conexões Evolution ativas — sinal antecipado de carga
  // no servidor (cada uma é uma sessão Baileys ao vivo) antes de precisar de
  // alerta por e-mail de verdade (que exigiria decidir um destinatário
  // "dono da infra", conceito que não existe ainda, só dono de organização).
  const connectedEvolutionCount = whatsappInstances.filter((i) => i.provider === "EVOLUTION" && i.status === "CONNECTED").length;
  // Só instância com sinal de verdade pra olhar — a maioria fica saudável
  // (recentDisconnectCount 0) e não deveria poluir o relatório.
  const instabilityRows = whatsappInstances
    .filter((i) => i.recentDisconnectCount > 0)
    .map((i) => ({
      userId: i.personalOwnerId,
      name: i.personalOwner.name,
      phoneNumber: i.phoneNumber,
      provider: i.provider,
      recentDisconnectCount: i.recentDisconnectCount,
      disconnectAlertLevel: i.disconnectAlertLevel,
      riskWindowStartedAt: i.riskWindowStartedAt,
      atRisk: i.recentDisconnectCount >= RISK_THRESHOLD,
      pausedCampaigns: pausedCampaignsByInstance.get(i.id) ?? 0,
      recentCampaignSent: recentCampaignSentByInstance.get(i.id) ?? 0,
    }))
    .sort((a, b) => b.recentDisconnectCount - a.recentDisconnectCount);

  // Possíveis negociações de lista fria: lead abordado por disparo em massa
  // (a mesma base de "prospecção fria" acima) cuja conversa já passou de 5
  // mensagens DELE — sinal de que não é só um "oi" isolado, virou uma
  // conversa de verdade que vale olhar como oportunidade. Exclui thread que
  // JÁ virou negócio (dealThreadIdSet) — senão um lead que já é negócio de
  // verdade (aberto, ganho ou até perdido) continuava contado como "possível",
  // quando na prática já deixou de ser possível pra ser um negócio real (ou
  // já decidido). Não usa dateWhere aqui de propósito (mesmo padrão de
  // manualOpenerReplies acima): o que é limitado ao período é o ENVIO que
  // originou o lead, não quantas respostas ele já mandou desde então.
  const coldThreadIds = Array.from(
    new Set(
      campaignRecipients
        .map((r) => r.threadId)
        .filter((id): id is string => !!id && !dealThreadIdSet.has(id)),
    ),
  );
  const COLD_POSSIBLE_DEAL_MIN_REPLIES = 5;
  // type != CALL: chamada perdida/recusada também vira WhatsAppMessage
  // INBOUND (ver lib/whatsapp/events.ts:handleIncomingCall) — não é
  // "mensagem do cliente" no sentido que importa aqui, e contar isso infla
  // o número sem o lead ter escrito nada de verdade.
  const [coldThreadReplyCounts, coldThreads] = coldThreadIds.length
    ? await Promise.all([
        prisma.whatsAppMessage.groupBy({
          by: ["threadId"],
          where: { organizationId, direction: "INBOUND", type: { not: "CALL" }, threadId: { in: coldThreadIds } },
          _count: true,
        }),
        // Fonte da verdade de qual instância (vendedor) é dona da conversa —
        // de propósito NÃO usa campaign.instanceId nem
        // CampaignRecipient.instanceId pra isso: numa campanha PIPELINE_BULK
        // (envio em massa do Pipeline) cada destinatário pode ter sido
        // mandado por uma instância diferente da instanceId "principal" da
        // campanha (ver comentário em Campaign.source no schema) — a própria
        // thread nunca erra sobre isso.
        prisma.whatsAppThread.findMany({ where: { id: { in: coldThreadIds } }, select: { id: true, instanceId: true } }),
      ])
    : [[], []];
  const coldThreadInstanceId = new Map(coldThreads.map((t) => [t.id, t.instanceId]));
  const possibleColdDealThreadIds = new Set(
    coldThreadReplyCounts.filter((t) => t._count > COLD_POSSIBLE_DEAL_MIN_REPLIES).map((t) => t.threadId),
  );
  const possibleColdDealsByInstance = new Map<string, Set<string>>();
  for (const threadId of possibleColdDealThreadIds) {
    const instanceId = coldThreadInstanceId.get(threadId);
    if (!instanceId) continue; // thread não encontrada (ex.: apagada) — não deveria acontecer, mas não é motivo pra quebrar o relatório
    if (!possibleColdDealsByInstance.has(instanceId)) possibleColdDealsByInstance.set(instanceId, new Set());
    possibleColdDealsByInstance.get(instanceId)!.add(threadId);
  }

  // Resposta "geral" — mesma exclusão de thread de negócio que "enviadas"
  // acima, senão uma resposta numa conversa de negócio contava em dobro
  // (aqui e em "Conversas de negócio"). Também não conta resposta a disparo
  // de lista fria puro, já contada em "prospecção fria" via CampaignRecipient.repliedAt.
  // (dealThreadIdSet já declarado lá em cima, reaproveitado aqui.)
  const organicThreadIds = Array.from(new Set(organicOutboundPairs.map((p) => p.threadId)));
  const generalThreadIds = organicThreadIds.filter((id) => !dealThreadIdSet.has(id));
  const inboundPairs = generalThreadIds.length
    ? await prisma.whatsAppMessage.groupBy({
        by: ["instanceId", "threadId"],
        where: {
          organizationId,
          direction: "INBOUND",
          threadId: { in: generalThreadIds },
          ...whatsappScopeWhere(effectiveScope),
          ...dateWhere("createdAt"),
        },
      })
    : [];

  const campaignStatsByInstance = new Map<string, { sent: number; replied: number }>();
  const campaignStatsByScript = new Map<string, { sent: number; replied: number }>();
  const campaignStatsByJobTitle = new Map<string, { sent: number; replied: number }>();
  for (const r of campaignRecipients) {
    // Instância de verdade de QUEM mandou esse destinatário específico — não
    // a "principal" da campanha (ver comentário na consulta de
    // campaignRecipients acima). Mesmo fallback `instanceId ??
    // campaign.instanceId` usado no motor de campanhas (lib/campaigns/
    // engine.ts) — null só acontece pra campanha MANUAL/LEAD_CAPTURE, que de
    // fato usa uma única instância pra todo mundo.
    const key = r.instanceId ?? r.campaign.instanceId;
    if (!campaignStatsByInstance.has(key)) campaignStatsByInstance.set(key, { sent: 0, replied: 0 });
    const stat = campaignStatsByInstance.get(key)!;
    stat.sent += 1;
    if (r.repliedAt) stat.replied += 1;

    // Chave = script + VERSÃO usada naquele envio (ver MessageScript.version):
    // correção de texto mantém a versão e continua somando no mesmo número;
    // "nova versão" recomeça a contar em outra linha. scriptVersion null =
    // envio de antes do versionamento (tratado como v1).
    const scriptKey = r.scriptId ? `${r.scriptId}:${r.scriptVersion ?? 1}` : "sem-script";
    if (!campaignStatsByScript.has(scriptKey)) campaignStatsByScript.set(scriptKey, { sent: 0, replied: 0 });
    const scriptStat = campaignStatsByScript.get(scriptKey)!;
    scriptStat.sent += 1;
    if (r.repliedAt) scriptStat.replied += 1;

    const jobTitleKey = r.contact.jobTitle || "Sem cargo cadastrado";
    if (!campaignStatsByJobTitle.has(jobTitleKey)) campaignStatsByJobTitle.set(jobTitleKey, { sent: 0, replied: 0 });
    const jobTitleStat = campaignStatsByJobTitle.get(jobTitleKey)!;
    jobTitleStat.sent += 1;
    if (r.repliedAt) jobTitleStat.replied += 1;
  }

  const campaignScriptIds = Array.from(new Set(Array.from(campaignStatsByScript.keys()).filter((k) => k !== "sem-script").map((k) => k.split(":")[0])));
  const campaignScripts = campaignScriptIds.length
    ? await prisma.messageScript.findMany({
        where: { id: { in: campaignScriptIds } },
        select: { id: true, name: true, version: true, steps: true, versionHistory: true },
      })
    : [];
  const campaignScriptById = new Map(campaignScripts.map((cs) => [cs.id, cs]));
  // Quantas versões DISTINTAS de cada script aparecem neste período — o
  // sufixo "· v2" só entra quando ajuda a distinguir (script já versionado ou
  // com mais de uma versão no resultado), pra não poluir quem nunca mexeu.
  const versionsSeenByScript = new Map<string, Set<number>>();
  for (const k of campaignStatsByScript.keys()) {
    if (k === "sem-script") continue;
    const [sid, ver] = k.split(":");
    if (!versionsSeenByScript.has(sid)) versionsSeenByScript.set(sid, new Set());
    versionsSeenByScript.get(sid)!.add(Number(ver));
  }
  // Texto daquela versão pra dica na tabela: a atual vem de `steps`; as
  // anteriores do arquivo em versionHistory (quando a correção sobrescreveu
  // o texto da mesma versão, vale o texto mais recente dela).
  const scriptVersionPreview = (scriptId: string, version: number): string | null => {
    const lib = campaignScriptById.get(scriptId);
    if (!lib) return null;
    const pick = (steps: unknown) => {
      const first = Array.isArray(steps) ? (steps[0] as { text?: string } | undefined)?.text : undefined;
      return first ? (first.length > 160 ? `${first.slice(0, 160)}…` : first) : null;
    };
    if (version === lib.version) return pick(lib.steps);
    const archived = Array.isArray(lib.versionHistory)
      ? (lib.versionHistory as { version: number; steps: unknown }[]).find((h) => h.version === version)
      : undefined;
    return archived ? pick(archived.steps) : null;
  };
  const scriptBreakdown = Array.from(campaignStatsByScript.entries())
    .map(([key, s]) => {
      if (key === "sem-script") {
        return { id: key, name: "Sem script identificado", preview: null as string | null, sent: s.sent, replied: s.replied, replyRate: s.sent > 0 ? Math.round((s.replied / s.sent) * 100) : 0 };
      }
      const [scriptId, versionStr] = key.split(":");
      const version = Number(versionStr);
      const lib = campaignScriptById.get(scriptId);
      const showVersion = (lib?.version ?? 1) > 1 || (versionsSeenByScript.get(scriptId)?.size ?? 0) > 1;
      const baseName = lib?.name ?? "Script removido";
      return {
        id: key,
        name: showVersion ? `${baseName} · v${version}` : baseName,
        preview: scriptVersionPreview(scriptId, version),
        sent: s.sent,
        replied: s.replied,
        replyRate: s.sent > 0 ? Math.round((s.replied / s.sent) * 100) : 0,
      };
    })
    .sort((a, b) => b.sent - a.sent);

  const cargoBreakdown = Array.from(campaignStatsByJobTitle.entries())
    .map(([label, s]) => ({
      label,
      sent: s.sent,
      replied: s.replied,
      replyRate: s.sent > 0 ? Math.round((s.replied / s.sent) * 100) : 0,
    }))
    .sort((a, b) => b.sent - a.sent);

  // groupBy não alcança campo de relação (thread.contactId) — resolve à
  // parte. Thread sem Contact vinculado (aba "Geral") não entra nas métricas
  // de resposta/conversão, só quem é lead de verdade mesmo.
  const allThreadIds = Array.from(new Set([...inboundPairs.map((p) => p.threadId), ...outboundPairs.map((p) => p.threadId)]));
  const threads = allThreadIds.length
    ? await prisma.whatsAppThread.findMany({
        where: { id: { in: allThreadIds } },
        select: { id: true, contactId: true, createdAt: true },
      })
    : [];
  const contactIdByThread = new Map(threads.map((t) => [t.id, t.contactId]));

  // "Comparar período" — junta os números de negócio (ganho/perdido, ver
  // compareWonCount/compareWonTotalValue/compareClosedCount lá em cima). null
  // quando a comparação está desligada.
  const compareData =
    compareMode && comparePeriod
      ? {
          mode: compareMode,
          rangeLabel: comparePeriod.rangeLabel,
          wonCount: compareWonCount,
          wonTotalValue: compareWonTotalValue,
          wonGrossTotalValue: compareWonGrossTotalValue,
          lostCount: compareLostCount,
          closedCount: compareClosedCount,
          winRate: compareClosedCount > 0 ? Math.round((compareWonCount / compareClosedCount) * 100) : 0,
          avgWonValue: compareWonCount > 0 ? compareWonTotalValue / compareWonCount : 0,
        }
      : null;

  const contactedContactIds = Array.from(
    new Set(outboundPairs.map((p) => contactIdByThread.get(p.threadId)).filter((id): id is string => !!id)),
  );
  // Atribuição por dono: só conta como "conversão" do vendedor se ele mesmo
  // for o dono do negócio ganho — senão um vendedor que só mandou uma
  // mensagem avulsa levaria crédito por venda fechada por outro colega.
  const wonDeals = contactedContactIds.length
    ? await prisma.deal.findMany({
        where: { organizationId, status: "WON", contactId: { in: contactedContactIds }, ...dateWhere("closedAt") },
        select: { contactId: true, ownerId: true },
      })
    : [];
  const wonOwnersByContact = new Map<string, Set<string>>();
  for (const d of wonDeals) {
    if (!wonOwnersByContact.has(d.contactId)) wonOwnersByContact.set(d.contactId, new Set());
    wonOwnersByContact.get(d.contactId)!.add(d.ownerId);
  }

  const sentCountByInstance = new Map(sentByInstance.map((row) => [row.instanceId, row._count]));
  const outboundPairsByInstance = new Map<string | null, typeof outboundPairs>();
  for (const pair of outboundPairs) {
    const rows = outboundPairsByInstance.get(pair.instanceId);
    if (rows) rows.push(pair);
    else outboundPairsByInstance.set(pair.instanceId, [pair]);
  }
  const inboundPairsByInstance = new Map<string | null, typeof inboundPairs>();
  for (const pair of inboundPairs) {
    const rows = inboundPairsByInstance.get(pair.instanceId);
    if (rows) rows.push(pair);
    else inboundPairsByInstance.set(pair.instanceId, [pair]);
  }

  const whatsappStats = whatsappInstances.map((inst) => {
    const sent = sentCountByInstance.get(inst.id) ?? 0;
    const outboundForInst = outboundPairsByInstance.get(inst.id) ?? [];
    // Denominador da taxa de resposta "Geral" precisa do MESMO universo do
    // numerador (inboundPairs, que exclui thread de negócio — ver
    // generalThreadIds acima) e de "sent" (sentByInstance, idem) — usar
    // outboundPairs inteiro aqui (que de propósito INCLUI thread de negócio,
    // pra alimentar conversão) infla o denominador com contato que nunca
    // pode aparecer no numerador, subestimando a taxa de resposta.
    const generalContactedContacts = new Set(
      outboundForInst
        .filter((p) => !dealThreadIdSet.has(p.threadId))
        .map((p) => contactIdByThread.get(p.threadId))
        .filter((id): id is string => !!id),
    );
    const repliedContacts = new Set(
      (inboundPairsByInstance.get(inst.id) ?? [])
        .map((p) => contactIdByThread.get(p.threadId))
        .filter((id): id is string => !!id),
    ).size;
    const replyRate =
      generalContactedContacts.size > 0 ? Math.round((repliedContacts / generalContactedContacts.size) * 100) : 0;
    // Conversão em venda propositalmente olha TODO contato abordado
    // organicamente (inclusive quem já é thread de negócio) — ver comentário
    // na query de organicOutboundPairs.
    const allContactedContacts = new Set(
      outboundForInst.map((p) => contactIdByThread.get(p.threadId)).filter((id): id is string => !!id),
    );
    const convertedForInst = Array.from(allContactedContacts).filter((cid) =>
      wonOwnersByContact.get(cid)?.has(inst.personalOwnerId),
    ).length;
    const conversionRate =
      allContactedContacts.size > 0 ? Math.round((convertedForInst / allContactedContacts.size) * 100) : 0;
    const campaignStats = campaignStatsByInstance.get(inst.id) ?? { sent: 0, replied: 0 };
    const campaignReplyRate =
      campaignStats.sent > 0 ? Math.round((campaignStats.replied / campaignStats.sent) * 100) : 0;
    const manualProspectStats = manualProspectByInstance.get(inst.id) ?? { sent: 0, replied: 0 };
    const manualProspectReplyRate =
      manualProspectStats.sent > 0 ? Math.round((manualProspectStats.replied / manualProspectStats.sent) * 100) : 0;
    const possibleColdDeals = possibleColdDealsByInstance.get(inst.id)?.size ?? 0;

    return {
      userId: inst.personalOwnerId,
      name: inst.personalOwner.name,
      connected: inst.status === "CONNECTED",
      sent,
      contacted: generalContactedContacts.size,
      replied: repliedContacts,
      replyRate,
      conversionRate,
      campaignSent: campaignStats.sent,
      campaignReplied: campaignStats.replied,
      campaignReplyRate,
      manualProspectSent: manualProspectStats.sent,
      manualProspectReplied: manualProspectStats.replied,
      manualProspectReplyRate,
      possibleColdDeals,
    };
  });

  // ─── WhatsApp dos negócios: só conversa de contato que já virou negócio
  // (aberto, ganho ou perdido) — exclui "WhatsApp Geral". Aqui entram
  // métricas de tempo, que exigem olhar as mensagens em ordem, não só contar.
  // dealContactIds/dealThreads/dealThreadIds já calculados lá em cima (o
  // bloco "Geral" precisa deles pra excluir thread de negócio da contagem).
  const dealMessages = await dealMessagesPromise;

  const dealMessagesByThread = new Map<string, typeof dealMessages>();
  for (const m of dealMessages) {
    if (!dealMessagesByThread.has(m.threadId)) dealMessagesByThread.set(m.threadId, []);
    dealMessagesByThread.get(m.threadId)!.push(m);
  }

  const dealThreadStats = dealThreads.map((t) => {
    const msgs = dealMessagesByThread.get(t.id) ?? [];
    const contacted = msgs.some((m) => m.direction === "OUTBOUND");
    const responded = msgs.some((m) => m.direction === "INBOUND");

    // Tempo até 1ª resposta do vendedor: só faz sentido quando o lead fala
    // primeiro — procura a 1ª mensagem OUTBOUND depois dessa 1ª INBOUND.
    let firstResponseMs: number | null = null;
    if (msgs.length > 0 && msgs[0].direction === "INBOUND") {
      const firstInboundAt = msgs[0].createdAt;
      const firstReply = msgs.find((m) => m.direction === "OUTBOUND" && m.createdAt > firstInboundAt);
      if (firstReply) firstResponseMs = firstReply.createdAt.getTime() - firstInboundAt.getTime();
    }

    // Duração: tempo entre a 1ª e a última mensagem — precisa de pelo menos
    // duas mensagens pra existir "conversa" de fato.
    const durationMs =
      msgs.length >= 2 ? msgs[msgs.length - 1].createdAt.getTime() - msgs[0].createdAt.getTime() : null;

    return { instanceId: t.instanceId, contactId: t.contactId, contacted, responded, firstResponseMs, durationMs };
  });

  const dealThreadStatsByInstance = new Map<string | null, typeof dealThreadStats>();
  for (const thread of dealThreadStats) {
    const rows = dealThreadStatsByInstance.get(thread.instanceId);
    if (rows) rows.push(thread);
    else dealThreadStatsByInstance.set(thread.instanceId, [thread]);
  }
  const dealOutboundByInstance = new Map<string | null, { count: number; firstSentAt: Date }>();
  for (const message of dealMessages) {
    if (message.direction !== "OUTBOUND") continue;
    const current = dealOutboundByInstance.get(message.instanceId);
    if (!current) {
      dealOutboundByInstance.set(message.instanceId, { count: 1, firstSentAt: message.createdAt });
      continue;
    }
    current.count += 1;
    if (message.createdAt < current.firstSentAt) current.firstSentAt = message.createdAt;
  }

  // Teto do período pra "msgs/dia": o fim do filtro selecionado, não "agora"
  // — senão filtrar um período passado (ex.: um mês já fechado) dilui a
  // média dividindo por "dias até hoje" em vez de pelos dias do próprio
  // período, subestimando a métrica.
  const messagesPerDayPeriodEnd = new Date(Math.min(rangeTo?.getTime() ?? Date.now(), Date.now()));

  const dealWhatsappStats = whatsappInstances
    .map((inst) => {
      const instThreads = dealThreadStatsByInstance.get(inst.id) ?? [];
      const contactedThreads = instThreads.filter((t) => t.contacted);
      const respondedThreads = contactedThreads.filter((t) => t.responded);
      const outboundSummary = dealOutboundByInstance.get(inst.id);
      const sentInScope = outboundSummary?.count ?? 0;

      const responseRate =
        contactedThreads.length > 0 ? Math.round((respondedThreads.length / contactedThreads.length) * 100) : null;

      const contactIdsForInst = contactedThreads.map((t) => t.contactId).filter((id): id is string => !!id);
      const convertedForInst = contactIdsForInst.filter((cid) =>
        wonOwnersByContact.get(cid)?.has(inst.personalOwnerId),
      ).length;
      const conversionRate =
        contactIdsForInst.length > 0 ? Math.round((convertedForInst / contactIdsForInst.length) * 100) : null;

      const responseTimes = instThreads.map((t) => t.firstResponseMs).filter((ms): ms is number => ms !== null);
      const avgFirstResponseMs =
        responseTimes.length > 0 ? responseTimes.reduce((a, b) => a + b, 0) / responseTimes.length : null;

      const durations = instThreads.map((t) => t.durationMs).filter((ms): ms is number => ms !== null);
      const avgDurationMs = durations.length > 0 ? durations.reduce((a, b) => a + b, 0) / durations.length : null;

      const firstSentAt = outboundSummary?.firstSentAt ?? null;
      const activeDays = firstSentAt ? daysSince(firstSentAt, messagesPerDayPeriodEnd) + 1 : 1;
      const messagesPerDay = sentInScope > 0 ? sentInScope / activeDays : 0;

      return {
        userId: inst.personalOwnerId,
        name: inst.personalOwner.name,
        conversations: instThreads.length,
        sent: sentInScope,
        responseRate,
        conversionRate,
        avgFirstResponseMs,
        avgDurationMs,
        messagesPerDay,
      };
    })
    .filter((s) => s.conversations > 0);

  // Um card só por vendedor, juntando as duas fontes acima (mesma pessoa,
  // métricas complementares) — bem melhor de ler do que duas tabelas largas
  // que a pessoa tem que cruzar mentalmente pelo nome.
  const dealWhatsappStatsByUser = new Map(dealWhatsappStats.map((d) => [d.userId, d]));
  // Mesmo raciocínio de activeMemberIds acima (ver comentário perto de
  // ownerStats) — instância de WhatsApp de quem já saiu pode continuar no
  // banco (só é limpa quando cai a conexão, ver cleanupInstanceIfDisconnected
  // em api/org/members/[userId]/route.ts), então sem esse filtro um
  // ex-consultor aparecia aqui também.
  const sellerWhatsappCards = whatsappStats
    .filter((w) => activeMemberIds.has(w.userId))
    .map((w) => ({
      ...w,
      deal: dealWhatsappStatsByUser.get(w.userId) ?? null,
    }));
  const hasWhatsapp = includeWhatsapp ? sellerWhatsappCards.length > 0 : Boolean(await hasWhatsappPromise);

  // ─── Meta mensal ────────────────────────────────────────────────────
  // Sempre o mês corrente (calendário de Brasília), independente do filtro
  // de período do resto do relatório acima — meta é "como estamos indo
  // agora", não uma pergunta sobre um período arbitrário escolhido. Também
  // sempre a organização inteira (ignora o filtro de equipe/responsável):
  // é uma meta só, do time todo, não uma por pessoa. `isOwner` já foi
  // calculado lá em cima (decide a aba "Processos").
  const [monthlyGoal, goalTeam] = await monthlyGoalAndTeamPromise;
  const { excludedOwnerIds: goalExcludedOwnerIds, activeSellerCount } = goalTeam;
  // Sócio (Dono) que fecha negócio da própria Reobote não deve contar como
  // meta do time (ver countsTowardGoal no schema/getGoalExcludedOwnerIds) —
  // igual ao card de meta do Início e ao Churrascômetro da TV.
  const goalWonAgg = loadSummary ? await prisma.deal.aggregate({
    where: {
      organizationId,
      status: "WON",
      closedAt: { gte: currentMonthStart },
      ...(goalExcludedOwnerIds.length > 0 ? { ownerId: { notIn: goalExcludedOwnerIds } } : {}),
    },
    _sum: { value: true },
  }) : null;
  const goalValue = monthlyGoal ? Number(monthlyGoal.value) : null;
  const goalAchievedValue = goalWonAgg?._sum.value ? Number(goalWonAgg._sum.value) : 0;
  const goalSuggestedValue = suggestedGoalValue(activeSellerCount);
  // Só sugere atualizar quando dá pra comparar com uma base conhecida —
  // meta sem `basedOnSellerCount` (salva antes desse campo existir) nunca
  // dispara a sugestão, só quando o time muda DEPOIS de uma meta que já
  // tinha uma base registrada (ver migration 20260803110000).
  const goalBasisChanged =
    monthlyGoal?.basedOnSellerCount != null && monthlyGoal.basedOnSellerCount !== activeSellerCount;
  // Pro marcador de ritmo no GoalCard — "dia X de Y do mês", sempre em
  // calendário de Brasília (nowParts já é isso), nunca no fuso do navegador
  // de quem está vendo a tela.
  const goalDaysElapsed = nowParts.day;
  const goalDaysInMonth = new Date(Date.UTC(nowParts.year, nowParts.month + 1, 0)).getUTCDate();

  return {
    pipelines,
    teamFilterOptions,
    memberFilterOptions,
    showTeamRanking,
    showTeamActivity,
    activePipeline,
    pipelineFilter,
    // Quem está no filtro (a exportação lista os negócios do mesmo recorte dos números).
    effectiveScope,
    // Tags JÁ normalizadas (o painel "Ver negócios" repassa pra lista somar o número do card).
    tags,
    // Período JÁ resolvido (ISO, ou null em "Tudo") — o painel "Ver
    // negócios" do ranking (ver relatorios/won-deals-button.tsx) usa estes
    // limites exatos pra listar os negócios de cada pessoa, em vez de
    // reinterpretar "Este mês"/"Tudo" por conta própria: assim a lista
    // sempre soma o mesmo número que o card de ranking mostrou.
    rangeFromIso: rangeFrom ? rangeFrom.toISOString() : null,
    rangeToIso: rangeTo ? rangeTo.toISOString() : null,
    openCount,
    wonCount,
    lostCount,
    closedCount,
    winRate,
    wonTotalValue,
    wonGrossTotalValue,
    openTotalValue,
    avgWonValue,
    compareData,
    creditTypeBreakdown,
    creditTypeTotalValue,
    stageData,
    dealsClosedRanking,
    topSellerRevenueShare,
    meetingsRanking,
    funnelActivityRanking,
    completedTasksRanking,
    attendanceRanking,
    attendanceSummary,
    attendanceRateOverall,
    conversionRanking,
    proposalsSentRanking,
    proposalsConversionRanking,
    proposalsSummary,
    proposalsConversionRate,
    crmTimeRanking,
    crmChangesRanking,
    teamActivityList,
    teamRanking,
    revenueTrendDaily,
    revenueTrendYtdDaily,
    statusSlices,
    lossBreakdown,
    maxLossCount,
    jobTitleBreakdown,
    sourceBreakdown,
    whatsappInstances,
    connectedEvolutionCount,
    instabilityRows,
    COLD_POSSIBLE_DEAL_MIN_REPLIES,
    scriptBreakdown,
    cargoBreakdown,
    sellerWhatsappCards,
    hasWhatsapp,
    currentMonthLabel,
    selectedMonthLabel,
    activeSellerCount,
    goalValue,
    goalAchievedValue,
    goalSuggestedValue,
    goalBasisChanged,
    goalDaysElapsed,
    goalDaysInMonth,
  };
  });
}
