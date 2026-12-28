import type { ReactNode } from "react";
import Link from "next/link";
import { Trophy, XCircle, CalendarCheck, Percent, UsersRound, Clock, Activity, UserCheck, Wallet, PhoneCall, FileText, FileCheck2, ListTodo, Target } from "lucide-react";
import { auth } from "@/lib/auth";
import { runWithTenant } from "@/lib/tenant-context";
import { formatCurrency } from "@/lib/format";
import { listConsultantFunnels, aggregateFunnelEntries } from "@/lib/goals/consultant-funnel";
import { ConsultantFunnelDisplay } from "@/components/consultant-funnel-display";
import { TeamFunnelSummary } from "@/components/team-funnel-summary";
import { EmptyState } from "@/components/empty-state";
import { Avatar } from "@/components/avatar";
import { DonutChart } from "@/components/charts/donut-chart";
import { DrillableTrendChart } from "@/components/charts/trend-area-chart";
import { PersonalHero, findRankingPosition } from "./personal-hero";
import { WonDealsButton } from "./won-deals-button";
import { MeetingsListButton } from "./meetings-list-button";
import type { MeetingListKind } from "@/lib/reports/meetings-list";
import { CompletedTasksButton } from "./completed-tasks-button";
import type { TaskListType } from "@/lib/reports/completed-tasks-list";
import { FunnelChart } from "@/components/charts/funnel-chart";
import { RankingLeaderboard } from "@/components/ranking-leaderboard";
import { RISK_THRESHOLD } from "@/lib/whatsapp/health-check";
import { TeamActivityList } from "./team-activity-list";
import { BarRow } from "./bar-row";
import { DateRangeFilter } from "./date-range-filter";
import { ComparePeriodFilter } from "./compare-period-filter";
import { TeamOwnerFilter } from "./team-owner-filter";
import { SituacaoFilter } from "./situacao-filter";
import { PipelineFilter } from "./pipeline-filter";
import { FiltersUrlRestore } from "./filters-url-restore";
import { ReportReturnRestore } from "./report-return-restore";
import { TagsFilter } from "./tags-filter";
import { ClearReportFilters } from "./clear-filters";
import { normalizeReportTags } from "@/lib/reports/tags";
import { normalizeReportPeople } from "@/lib/reports/people-filter";
import { GoalCard } from "./goal-card";
import { ExportButton } from "./export-button";
import { getCurrentUserArea } from "@/lib/user-area";
import { getCurrentMembership } from "@/lib/current-membership";
import { resolveAvatarUrl } from "@/lib/r2";
import { AdminReportsView } from "./admin-reports-view";
import { RhReportsView } from "./rh-reports-view";
import { getDeviceStats } from "@/lib/phone-devices/server";
import { MetaAdsReportView } from "./meta-ads-view";
import { ReportTabs } from "./report-tabs";
import { CommercialGuide, CommercialGuideSection } from "./commercial-guide";
import { seesOrganizationWideCommercialReport } from "@/lib/reports/scope";
import { getCommercialReportData } from "@/lib/reports/commercial-data";
import { getExecutiveReportData } from "@/lib/reports/executive-data";
import { AutoInsights, DeltaBadge } from "./auto-insights";
import { WeekdayHeatmap } from "./weekday-heatmap";
import { RankingCardsGrid, type RankingCardData } from "./ranking-cards-grid";
import { normalizeDateKeyRange } from "@/lib/date-ranges";
import { ExecutiveReportView } from "./executive-report-view";
import { JobTitleRanking } from "./job-title-ranking";
import { WhatsappSellerRanking } from "./whatsapp-seller-ranking";
import { CouponsReport } from "./coupons-report";
import { getCouponReport } from "@/lib/coupons";

type ReportSearchParam = string | string[] | undefined;

function firstSearchParam(value: ReportSearchParam): string | undefined {
  return typeof value === "string" ? value : Array.isArray(value) ? value[0] : undefined;
}

function integerSearchParam(value: ReportSearchParam): number | undefined {
  const raw = firstSearchParam(value);
  if (!raw || !/^\d+$/.test(raw)) return undefined;
  return Number(raw);
}

export default async function RelatoriosPage({
  searchParams,
}: {
  searchParams: Promise<{
    pipelineId?: ReportSearchParam;
    from?: ReportSearchParam;
    to?: ReportSearchParam;
    /** "all" = Tudo escolhido explicitamente no filtro (ver date-range-filter.tsx) — precisa ser distinguível de "nunca escolheu nada", ver lib/reports/commercial-data.ts. */
    range?: ReportSearchParam;
    /** Repetido (?who=team:<id>&who=owner:<id>) — equipes e consultores são unidos no filtro comercial. */
    who?: ReportSearchParam;
    /** "todos" | "ativos" | "inativos" — inclui/filtra consultores desativados (ver situacao-filter.tsx). */
    situacao?: ReportSearchParam;
    /** Repetido (?tag=A&tag=B) — o negócio entra se o contato tem QUALQUER uma (ver lib/reports/tags.ts). */
    tag?: ReportSearchParam;
    view?: ReportSearchParam;
    processPipelineId?: ReportSearchParam;
    /** "mirror" | "month" | "last3" | "year" | "custom" — ver lib/reports/period-compare.ts. */
    compare?: ReportSearchParam;
    /** "YYYY-MM-DD" — só usado quando compare === "custom" (ver compare-period-filter.tsx). */
    compareFrom?: ReportSearchParam;
    compareTo?: ReportSearchParam;
    execFromYear?: ReportSearchParam;
    execToYear?: ReportSearchParam;
    execMonth?: ReportSearchParam;
    execExact?: ReportSearchParam;
    topic?: ReportSearchParam;
  }>;
}) {
  const rawParams = await searchParams;
  const selectedRange = normalizeDateKeyRange(firstSearchParam(rawParams.from), firstSearchParam(rawParams.to));
  const comparisonRange = normalizeDateKeyRange(
    firstSearchParam(rawParams.compareFrom),
    firstSearchParam(rawParams.compareTo),
  );
  const pipelineIdParam = firstSearchParam(rawParams.pipelineId);
  const rangeParam = firstSearchParam(rawParams.range) === "all" ? "all" : undefined;
  const fromParam = rangeParam === "all" ? undefined : selectedRange?.from;
  const toParam = rangeParam === "all" ? undefined : selectedRange?.to;
  const whoParams = normalizeReportPeople(rawParams.who);
  // Processos/Administrativo continuam com um responsável por vez. O filtro
  // comercial, abaixo, recebe a lista completa.
  const whoParam = whoParams[0];
  const situacaoParam = firstSearchParam(rawParams.situacao);
  const tagParams = normalizeReportTags(rawParams.tag);
  const viewParam = firstSearchParam(rawParams.view);
  const requestedTopic = firstSearchParam(rawParams.topic);
  const activeTopic = requestedTopic && ["resumo", "vendas", "funil", "equipe", "whatsapp"].includes(requestedTopic)
    ? requestedTopic
    : "resumo";
  const processPipelineIdParam = firstSearchParam(rawParams.processPipelineId);
  const compareParam = firstSearchParam(rawParams.compare);
  const compareFromParam = comparisonRange?.from;
  const compareToParam = comparisonRange?.to;

  // Administrativo (pós-venda) vê um relatório próprio — funil/metas de
  // vendas não fazem sentido pra quem não vende. Sem aba: Administrativo
  // sempre cai direto aqui, nunca alterna pro comercial. from/to/who viram
  // o filtro de período/responsável do próprio relatório de processos (ver
  // admin-reports-view.tsx) — não tem relação com o filtro do comercial,
  // só reaproveita os mesmos nomes de parâmetro de URL.
  const area = await getCurrentUserArea();
  if (area === "RECURSOS_HUMANOS" && (await auth())!.user.role !== "OWNER") {
    const membership = await getCurrentMembership();
    const stats = await runWithTenant(membership!.organizationId, () => getDeviceStats(membership!.organizationId));
    return <RhReportsView stats={stats} />;
  }
  // Administrativo tem DUAS abas: o relatório dele (padrão) e o Comercial completo (?view=comercial),
  // este último lendo a organização inteira, só para leitura (ver lib/reports/scope.ts).
  const orgWideAdmin = seesOrganizationWideCommercialReport(area);
  if (area && area !== "VENDAS" && !(orgWideAdmin && viewParam === "comercial")) {
    const adminView = <AdminReportsView from={fromParam} to={toParam} who={whoParam} pipelineId={processPipelineIdParam} />;
    return orgWideAdmin ? (
      <div className="space-y-6">
        <ReportTabs variant="administrativo" active="administrativo" />
        {adminView}
      </div>
    ) : (
      adminView
    );
  }

  const session = await auth();
  const organizationId = session!.user.organizationId!;
  const userId = session!.user.id;

  // Só o Dono ganha a aba "Processos" — consultor/gerente/supervisor nunca
  // tiveram acesso ao módulo de Processos pra começo de conversa (ver
  // lib/processes/access.ts), então oferecer a aba pra eles não faz
  // sentido. Reaproveita o mesmo relatório do Administrativo: como quem tá
  // pedindo é Dono, `requireProcessAccess()` já devolve acesso total (sem
  // filtro de dono), então nem precisa de uma versão própria pra isso.
  // Roda ANTES de qualquer query do comercial abaixo — sem isso, a aba
  // "Processos" ficaria esperando o relatório de vendas inteiro carregar à
  // toa antes de mostrar algo completamente diferente.
  const isOwner = session!.user.role === "OWNER";
  const isManager = ["OWNER", "MANAGER"].includes(session!.user.role ?? "") || orgWideAdmin;
  const isSupervisor = session!.user.role === "SUPERVISOR" && !orgWideAdmin;
  const isMember = session!.user.role === "MEMBER" && !orgWideAdmin;
  // Consultor e supervisor têm uma visão pessoal (hero de "Meu desempenho")
  // em vez do "Panorama comercial" genérico — isPersonalView é o flag central.
  const isPersonalView = isMember || isSupervisor;
  const currentUserName = session!.user.name ?? "";

  // Visão consolidada da diretoria: só OWNER recebe a aba e só este ramo
  // executa a consulta irrestrita da organização. Um papel diferente que
  // digitar ?view=executivo manualmente cai no Comercial pelo fluxo normal.
  if (isOwner && viewParam === "executivo") {
    const selectedExecutiveMonth = integerSearchParam(rawParams.execMonth);
    const exactExecutiveValues = firstSearchParam(rawParams.execExact) === "1";
    const executiveData = await getExecutiveReportData(organizationId, {
      startYear: integerSearchParam(rawParams.execFromYear),
      endYear: integerSearchParam(rawParams.execToYear),
      throughMonth: selectedExecutiveMonth === undefined ? undefined : selectedExecutiveMonth - 1,
    });
    return (
      <div className="-mx-4 space-y-4 lg:mx-0 lg:space-y-6">
        <div className="px-4 lg:px-0">
          <ReportTabs active="executivo" />
        </div>
        <ExecutiveReportView data={executiveData} exactValues={exactExecutiveValues} />
      </div>
    );
  }

  // Cupons: só Dono e Gerente. getCouponReport confere o papel de novo no servidor (a partir do
  // banco, não do JWT); quem não puder cai no Comercial normal, nunca vê esta aba.
  const isManagerRole = session!.user.role === "MANAGER";
  if ((isOwner || isManagerRole) && viewParam === "cupons") {
    const couponReport = await getCouponReport();
    if (couponReport) {
      return (
        <div className="space-y-6">
          <ReportTabs variant={isOwner ? "owner" : "manager"} active="cupons" />
          <CouponsReport report={couponReport} />
        </div>
      );
    }
  }

  if (isOwner && viewParam === "processos") {
    return (
      <div className="space-y-6">
        <ReportTabs active="processos" />
        <AdminReportsView from={fromParam} to={toParam} who={whoParam} pipelineId={processPipelineIdParam} />
      </div>
    );
  }

  // Mesma lógica da aba "Processos" acima — roda antes de qualquer query do
  // comercial, e por conta própria (MetaAdsReportView busca os próprios
  // dados, ver meta-ads-view.tsx). Antes vivia sozinho em /relatorios/meta-ads
  // sem nenhum link pra lá; agora é só mais uma aba.
  if (isOwner && viewParam === "facebook") {
    return (
      <div className="space-y-6">
        <ReportTabs active="facebook" />
        {/* Mesmo mecanismo de restauração/padrão "Este mês" do relatório Comercial
            (ver lib/reports/commercial-data.ts) — sem isso, "Tudo" escolhido aqui
            não sobrevivia a um reload/nova aba, voltando pro "Este mês" sozinho. */}
        <FiltersUrlRestore />
        <MetaAdsReportView organizationId={organizationId} from={fromParam} to={toParam} range={rangeParam} />
      </div>
    );
  }

  // Only the commercial view renders the current user's portrait. The two
  // early-return views above should not wait for a membership query and an
  // R2 signed URL that they will never use.
  const currentUserPhotoUrlPromise = isPersonalView
    ? getCurrentMembership().then((membership) => resolveAvatarUrl(membership?.photoKey ?? session!.user.image))
    : Promise.resolve(null);
  const commercialDataPromise = getCommercialReportData({
    organizationId,
    userId,
    session: session!,
    pipelineIdParam,
    fromParam,
    toParam,
    rangeParam,
    whoParams,
    situacaoParam,
    tagParams,
    compareParam,
    compareFromParam,
    compareToParam,
    orgWide: orgWideAdmin,
    topic: activeTopic,
  });
  // Funil de Expectativa não respeita filtro de período/pipeline (é sempre o
  // mês corrente, igual à meta geral acima) — mesmo escopo "quem gerencia
  // quem" já usado em Equipes (ver lib/team-scope.ts); pra consultor, a
  // própria função já devolve só o próprio registro.
  const funnelEntriesPromise = runWithTenant(organizationId, () =>
    listConsultantFunnels(organizationId, userId, session!.user.role),
  );
  const [currentUserPhotoUrl, commercialData, funnelEntries] = await Promise.all([
    currentUserPhotoUrlPromise,
    commercialDataPromise,
    funnelEntriesPromise,
  ]);
  const ownFunnelEntry = isMember ? funnelEntries.find((e) => e.consultant.id === userId) ?? null : null;
  const funnelAggregate = !isMember ? aggregateFunnelEntries(funnelEntries) : null;

  const {
    pipelines,
    teamFilterOptions,
    memberFilterOptions,
    showTeamRanking,
    showTeamActivity,
    activePipeline,
    pipelineFilter,
    tags,
    rangeFromIso,
    rangeToIso,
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
  } = commercialData;

  // Rótulo do período no painel "Ver negócios" do card "Negócios fechados" —
  // mês por extenso quando o período é um mês civil inteiro (mesmo selo do
  // título), senão as datas, senão "Todo o histórico".
  const fmtDay = (d: string) => d.split("-").reverse().join("/");
  const periodLabel =
    selectedMonthLabel ??
    (fromParam && toParam ? `${fmtDay(fromParam)} – ${fmtDay(toParam)}` : rangeParam === "all" ? "Todo o histórico" : "Período selecionado");
  // Cada linha do ranking ganha "Ver negócios" — os limites são os JÁ
  // resolvidos pelo relatório (rangeFromIso/rangeToIso) e o mesmo funil, pra
  // lista de cada pessoa somar exatamente o número que está no card.
  const dealsClosedRankingWithAction = dealsClosedRanking.map((entry) => ({
    ...entry,
    action: (
      <WonDealsButton
        ownerId={entry.id}
        ownerName={entry.name}
        photoUrl={entry.photoUrl ?? null}
        fromIso={rangeFromIso}
        toIso={rangeToIso}
        pipelineId={pipelineFilter.pipelineId ?? null}
        tags={tags}
        periodLabel={periodLabel}
      />
    ),
  }));

  // Cada número do detalhamento de "Videochamadas e visitas" vira um link pra
  // lista dos clientes/negócios daquela contagem (mesmo período do relatório).
  const MEETING_DETAIL_KINDS: Record<string, MeetingListKind> = {
    Visitas: "VISIT",
    Videochamadas: "VIDEO_CALL",
    Agendados: "SCHEDULED",
    "Não compareceu": "NO_SHOW",
    Remarcados: "RESCHEDULED",
  };
  const meetingsRankingWithLists = meetingsRanking.map((entry) => ({
    ...entry,
    details: entry.details?.map((detail) => {
      const kind = MEETING_DETAIL_KINDS[detail.label];
      if (!kind || typeof detail.value !== "number" || detail.value <= 0) return detail;
      return {
        ...detail,
        action: (
          <MeetingsListButton
            kind={kind}
            count={detail.value}
            ownerId={entry.id}
            ownerName={entry.name}
            photoUrl={entry.photoUrl ?? null}
            fromIso={rangeFromIso}
            toIso={rangeToIso}
            periodLabel={periodLabel}
          />
        ),
      };
    }),
  }));

  // "Tarefas concluídas": cada tipo (ligação, nota, visita…) e o total viram
  // link pra lista de tarefas daquela contagem. Os rótulos são os mesmos de
  // taskTypeLabels em lib/reports/commercial-data.ts.
  const TASK_DETAIL_TYPES: Record<string, TaskListType> = {
    "ligação": "CALL",
    WhatsApp: "WHATSAPP",
    "e-mail": "EMAIL",
    videochamada: "VIDEO_CALL",
    visita: "VISIT",
    proposta: "PROPOSAL",
    nota: "NOTE",
    outro: "OTHER",
  };
  const completedTasksRankingWithLists = completedTasksRanking.map((entry) => {
    const common = {
      ownerId: entry.id,
      ownerName: entry.name,
      photoUrl: entry.photoUrl ?? null,
      fromIso: rangeFromIso,
      toIso: rangeToIso,
      periodLabel,
    };
    return {
      ...entry,
      details: entry.details?.map((detail) => {
        const type = TASK_DETAIL_TYPES[detail.label];
        if (!type || typeof detail.value !== "number" || detail.value <= 0) return detail;
        return { ...detail, action: <CompletedTasksButton type={type} count={detail.value} {...common} /> };
      }),
      action: <CompletedTasksButton type={null} {...common} />,
    };
  });

  // Dados necessários pro PersonalHero — extraídos dos rankings já computados.
  const personalRankingPos = isPersonalView
    ? findRankingPosition(dealsClosedRanking, currentUserName)
    : null;

  // Cards do ranking do time (ver RankingCardsGrid) — array em vez de JSX solto
  // de propósito: é o que deixa a pessoa arrastar pra reordenar (a grade
  // precisa de um id estável por card pra isso). Ordem aqui = ordem padrão até
  // alguém mexer pela 1ª vez (guardada só no navegador dela).
  const rankingCards: RankingCardData[] = [
    {
      id: "dealsClosed",
      icon: <Trophy className="h-4 w-4 text-neutral-400 dark:text-neutral-500" strokeWidth={2} />,
      title: "Negócios fechados",
      body: (
        // Time inteiro, não só o top 8 (ver comentário em
        // lib/reports/commercial-data.ts) — rola dentro do card em vez de
        // esticar o card (e a fileira inteira, já que os cards dividem altura
        // por serem da mesma fileira) até o tamanho do time.
        <RankingLeaderboard entries={dealsClosedRankingWithAction} emptyLabel="Nenhum negócio ganho ainda" />
      ),
    },
    {
      id: "meetings",
      icon: <CalendarCheck className="h-4 w-4 text-neutral-400 dark:text-neutral-500" strokeWidth={2} />,
      title: "Videochamadas e visitas",
      body: (
        // Só conta quem o cliente de fato COMPARECEU — agendada que virou
        // no-show ou remarcação não é videochamada realizada (ver comentário
        // em lib/reports/commercial-data.ts). O detalhamento por consultor
        // (agendadas/no-show/remarcadas) mostra onde cada um está perdendo
        // videochamada, não só o número final.
        <RankingLeaderboard entries={meetingsRankingWithLists} emptyLabel="Nenhuma videochamada ou visita realizada ainda" />
      ),
    },
    {
      id: "funnelActivity",
      icon: <PhoneCall className="h-4 w-4 text-neutral-400 dark:text-neutral-500" strokeWidth={2} />,
      title: "Movimentação no funil",
      body: (
        // Ligação + proposta + WhatsApp registrados (ver comentário em
        // lib/reports/commercial-data.ts) — diferente do card de
        // videochamadas/visitas, esses 3 tipos não têm "resultado" pra
        // separar: a própria Activity existir já é o registro de que a ação
        // aconteceu.
        <RankingLeaderboard entries={funnelActivityRanking} emptyLabel="Nenhuma ligação, proposta ou WhatsApp registrado ainda" />
      ),
    },
    {
      id: "completedTasks",
      icon: <ListTodo className="h-4 w-4 text-neutral-400 dark:text-neutral-500" strokeWidth={2} />,
      title: "Tarefas concluídas",
      body: <RankingLeaderboard entries={completedTasksRankingWithLists} emptyLabel="Nenhuma tarefa concluída ainda" />,
    },
    {
      id: "attendance",
      icon: <UserCheck className="h-4 w-4 text-neutral-400 dark:text-neutral-500" strokeWidth={2} />,
      title: "Taxa de comparecimento",
      // Total do time (não por consultor) — bate o olho na taxa geral antes de
      // abrir o detalhamento por pessoa logo abaixo. Mesma régua do ranking:
      // só conta quem já teve videochamada/visita com resultado final
      // (compareceu ou no-show), remarcado fica de fora — ver comentário em
      // lib/reports/commercial-data.ts.
      subheader:
        attendanceRateOverall !== null ? (
          <div className="mb-2 flex shrink-0 items-baseline justify-between gap-3 border-b border-neutral-100 pb-3 dark:border-neutral-800">
            <div>
              <span className="text-2xl font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">{attendanceRateOverall}%</span>
              <span className="ml-2 text-xs text-neutral-500 dark:text-neutral-400">do time compareceu</span>
            </div>
            <span className="text-right text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
              {attendanceSummary.attended.toLocaleString("pt-BR")} de {(attendanceSummary.attended + attendanceSummary.noShow).toLocaleString("pt-BR")}
              {attendanceSummary.noShow > 0 ? ` · ${attendanceSummary.noShow.toLocaleString("pt-BR")} ausências` : ""}
            </span>
          </div>
        ) : null,
      body: (
        <RankingLeaderboard entries={attendanceRanking} emptyLabel="Nenhuma videochamada ou visita com resultado registrado ainda" />
      ),
    },
    {
      id: "conversion",
      icon: <Percent className="h-4 w-4 text-neutral-400 dark:text-neutral-500" strokeWidth={2} />,
      title: "Taxa de conversão",
      body: <RankingLeaderboard entries={conversionRanking} emptyLabel="Nenhum negócio na carteira ainda" />,
    },
    // Propostas comerciais (módulo Proposal, ver lib/proposals). Dois cards
    // com o MESMO resumo no topo — volume enviado e conversão contam a mesma
    // coorte (propostas com data de envio no período), só ordenam diferente:
    // quem manda mais × quem aceita mais. O resumo mostra TODOS os desfechos
    // (recusada, refeita, cancelada, pendente), não só aceitas: porcentagem
    // sozinha engana e "pendente" é o que denuncia proposta que ninguém
    // acompanhou.
    {
      id: "proposalsSent",
      icon: <FileText className="h-4 w-4 text-neutral-400 dark:text-neutral-500" strokeWidth={2} />,
      title: "Propostas enviadas",
      subheader:
        proposalsSummary.sent > 0 ? (
          <div className="mb-3 border-b border-neutral-100 pb-3 dark:border-neutral-800">
            <p className="mb-2 text-sm font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">{proposalsSummary.sent.toLocaleString("pt-BR")} enviadas no período</p>
            <dl className="grid grid-cols-2 gap-x-5 gap-y-1 text-xs">
              {[
                { label: "Aceitas", value: proposalsSummary.accepted },
                { label: "Pendentes", value: proposalsSummary.pending },
                { label: "Recusadas", value: proposalsSummary.declined },
                { label: "Refeitas", value: proposalsSummary.superseded },
                { label: "Canceladas", value: proposalsSummary.cancelled },
              ].map(({ label, value }) => (
                <div key={label} className="flex justify-between gap-2">
                  <dt className="text-neutral-500 dark:text-neutral-400">{label}</dt>
                  <dd className="font-semibold tabular-nums text-neutral-800 dark:text-neutral-200">{value.toLocaleString("pt-BR")}</dd>
                </div>
              ))}
            </dl>
          </div>
        ) : null,
      body: (
        <RankingLeaderboard entries={proposalsSentRanking} emptyLabel="Nenhuma proposta enviada no período" />
      ),
    },
    {
      id: "proposalsConversion",
      icon: <FileCheck2 className="h-4 w-4 text-neutral-400 dark:text-neutral-500" strokeWidth={2} />,
      title: "Conversão de propostas",
      subheader:
        proposalsConversionRate !== null ? (
          <div className="mb-3 border-b border-neutral-100 pb-3 dark:border-neutral-800">
            <p className="flex items-baseline justify-between gap-3">
              <span className="text-2xl font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">{proposalsConversionRate}%</span>
              <span className="text-right text-xs tabular-nums text-neutral-500 dark:text-neutral-400">{proposalsSummary.accepted.toLocaleString("pt-BR")} de {proposalsSummary.sent.toLocaleString("pt-BR")} aceitas</span>
            </p>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800">
              <div className="h-full rounded-full bg-emerald-500" style={{ width: `${Math.min(100, proposalsConversionRate)}%` }} />
            </div>
            {proposalsSummary.pending > 0 && <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">{proposalsSummary.pending.toLocaleString("pt-BR")} sem resposta; não entram na taxa.</p>}
          </div>
        ) : null,
      body: (
        <RankingLeaderboard entries={proposalsConversionRanking} emptyLabel="Nenhuma proposta enviada no período" />
      ),
    },
    // Ranking de equipes (só quando existe mais de uma configurada, ver
    // showTeamRanking) — pedido explícito: "o ranking [de equipes] dá pra
    // entrar nesse scroll lateral também". Antes era um card full-width
    // solto abaixo da fileira; agora é só mais um card dela, arrastável e
    // alcançável pelo mesmo scroll lateral que os outros.
    ...(showTeamRanking && teamRanking.length > 0
      ? [
          {
            id: "teamRanking",
            icon: <UsersRound className="h-4 w-4 text-neutral-400 dark:text-neutral-500" strokeWidth={2} />,
            title: "Ranking de equipes",
            body: (
              <RankingLeaderboard entries={teamRanking} emptyLabel="Nenhuma equipe configurada ainda" />
            ),
          } satisfies RankingCardData,
        ]
      : []),
  ];
  const openInActivePipeline = stageData.reduce((total, stage) => total + stage.count, 0);
  const hasWonTrend = revenueTrendDaily.some((day) => day.value > 0);

  return (
    <div className="space-y-6 pb-8 sm:space-y-8">
      <ReportReturnRestore />
      <div className="space-y-4">
        {isOwner && <ReportTabs active="comercial" />}
        {isManagerRole && !orgWideAdmin && <ReportTabs variant="manager" active="comercial" />}
        {orgWideAdmin && <ReportTabs variant="administrativo" active="comercial" />}
        {/* Título em cima e a barra de filtros embaixo, em largura inteira: com
            funil + equipe + tags + período + comparação, os filtros não cabem
            mais ao lado do título (era o que fazia a fileira pular de lado
            conforme se escolhia filtro). Agrupados por assunto — "Período" e
            "Filtrar por" — em vez de uma fileira só de caixas iguais. */}
        <div className="flex flex-col gap-4">
          {!isPersonalView && (
            <div className="min-w-0">
              {/* Nome do mês em destaque ao lado do título quando o período
                  selecionado bate com um mês civil inteiro (ver
                  selectedMonthLabel em lib/reports/commercial-data.ts) —
                  pedido explícito: o botão do filtro ("Há 2 meses") sozinho
                  não diz QUAL mês é. flex-wrap: no celular (título grande +
                  selo já não cabem lado a lado) o selo desce pra própria
                  linha em vez de espremer o título. */}
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl font-semibold tracking-tight text-neutral-900 sm:text-3xl dark:text-neutral-100">
                  Resultados comerciais
                </h1>
                {selectedMonthLabel && (
                  <span className="inline-flex shrink-0 items-center rounded-full bg-brand/10 px-2.5 py-0.5 text-xs font-semibold text-brand sm:px-3 sm:py-1 sm:text-sm dark:bg-brand/20">
                    {selectedMonthLabel}
                  </span>
                )}
              </div>
            </div>
          )}
          {isPersonalView && (
            // Filtros compactos (sem o bloco de título) — o PersonalHero ocupa o topo
            <p className="min-w-0 text-[11px] font-semibold tracking-[0.14em] text-neutral-400 uppercase dark:text-neutral-500">
              Relatórios
            </p>
          )}
          <div className="flex flex-col gap-4 lg:flex-row lg:flex-wrap lg:items-end lg:gap-x-8 lg:gap-y-3">
            <FiltersUrlRestore />
            <FilterGroup label="Período">
              <DateRangeFilter defaultMode="this-month" />
              <ComparePeriodFilter />
            </FilterGroup>
            <FilterGroup label="Filtrar por">
              <PipelineFilter pipelines={pipelines.map((p) => ({ id: p.id, name: p.name }))} />
              {!isMember && (
                <TeamOwnerFilter teams={teamFilterOptions} members={memberFilterOptions} currentUserId={userId} multiple />
              )}
              {!isMember && <SituacaoFilter />}
              <TagsFilter />
              <ClearReportFilters />
            </FilterGroup>
            <div className="flex justify-end lg:ml-auto">
              <ExportButton endpoint="/api/reports/export/comercial" />
            </div>
          </div>
        </div>

        {/* Hero personalizado por cargo — visível só pra consultor/supervisor */}
        {isPersonalView && (
          <PersonalHero
            name={currentUserName}
            photoUrl={currentUserPhotoUrl}
            role={isMember ? "MEMBER" : "SUPERVISOR"}
            wonCount={wonCount}
            wonTotalValue={wonTotalValue}
            avgWonValue={avgWonValue}
            winRate={winRate}
            rankingPosition={personalRankingPos}
            totalRankingMembers={dealsClosedRanking.length}
            currentMonthLabel={currentMonthLabel}
          />
        )}
      </div>

      <CommercialGuide showWhatsapp={hasWhatsapp || activeTopic === "whatsapp"}>
      <CommercialGuideSection topic="resumo">
      {(isOwner || goalValue !== null) && (
        <GoalCard
          monthLabel={currentMonthLabel}
          goalValue={goalValue}
          achievedValue={goalAchievedValue}
          isOwner={isOwner}
          daysElapsed={goalDaysElapsed}
          daysInMonth={goalDaysInMonth}
          sellerCount={activeSellerCount}
          suggestedValue={goalSuggestedValue}
          goalBasisChanged={goalBasisChanged}
        />
      )}

      {/* Insights automáticos — resumo das observações mais relevantes do período */}
      <AutoInsights
        wonCount={wonCount}
        wonTotalValue={wonTotalValue}
        compareData={compareData}
        winRate={winRate}
        dealsClosedRanking={dealsClosedRanking}
        lossBreakdown={lossBreakdown}
        topSellerRevenueShare={topSellerRevenueShare}
        revenueTrendDaily={revenueTrendDaily}
      />

      {/* ─── Funil de Expectativa — pedido explícito: dar mais atenção a
           essa funcionalidade aqui e no Início (não só em Configurações →
           Equipes). Logo no topo da aba que abre primeiro ("Resumo"), com
           destaque visual (cor da marca), igual ao Início. Sempre o mês
           corrente, nunca os filtros de período/pipeline acima. Consultor vê
           o próprio funil; Supervisor, a própria equipe somada; Gerente/Dono,
           todas as equipes juntas — mesmo escopo de Equipes, só leitura
           aqui (o link abaixo leva pra editar). ── */}
      {isMember ? (
        ownFunnelEntry && (
          <div className="card border-brand/30 bg-brand/[0.04] p-4 sm:p-5 dark:border-brand/25 dark:bg-brand/[0.07]">
            <div className="mb-4 flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand/15 dark:bg-brand/20">
                <Target className="h-5 w-5 text-brand" strokeWidth={2} />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-medium tracking-wide text-brand uppercase">Meta do mês</p>
                <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">Funil de Expectativa</h2>
              </div>
            </div>
            <ConsultantFunnelDisplay
              goal={ownFunnelEntry.goal}
              expectation={ownFunnelEntry.expectation}
              real={ownFunnelEntry.real}
              businessDays={ownFunnelEntry.businessDays}
            />
          </div>
        )
      ) : (
        funnelAggregate && (
          <TeamFunnelSummary
            accent
            eyebrow={isSupervisor ? "Minha equipe" : "Meta do mês"}
            title={isSupervisor ? "Funil de Expectativa da equipe" : "Funil de Expectativa — todas as equipes"}
            totalTargetValue={funnelAggregate.totalTargetValue}
            consultantsWithGoal={funnelAggregate.consultantsWithGoal}
            totalConsultants={funnelAggregate.totalConsultants}
            callsPerDayTotal={funnelAggregate.callsPerDayTotal}
            expectation={funnelAggregate.expectation}
            real={funnelAggregate.real}
            action={
              <Link
                href="/configuracoes/equipes"
                className="text-xs font-medium text-brand underline decoration-brand/40 underline-offset-2 hover:decoration-brand"
              >
                Editar metas por consultor →
              </Link>
            }
          />
        )
      )}

      {/* ─── Visão geral ────────────────────────────────────────────── */}
      <section className="space-y-6">
        <SectionHeading eyebrow="Visão geral" title="Como o funil está hoje" />
        <div className="grid grid-cols-12 items-start gap-5">
          <div className="card col-span-12 p-6 lg:col-span-4">
            <p className="text-sm font-medium text-neutral-500 dark:text-neutral-400">Negócios por status</p>
            <div className="mt-4">
              <DonutChart slices={statusSlices} centerValue={`${winRate}%`} centerLabel="conversão" />
            </div>
            {compareData && (
              <div className="mt-4 space-y-2 border-t border-neutral-100 pt-3 dark:border-neutral-800">
                <p className="text-[11px] text-neutral-400 dark:text-neutral-500">
                  Comparando com o período selecionado: {compareData.rangeLabel}
                </p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                  <span className="inline-flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
                    Ganhos
                    <DeltaBadge current={wonCount} previous={compareData.wonCount} compareLabel={compareData.rangeLabel} />
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
                    Perdidos
                    <DeltaBadge current={lostCount} previous={compareData.lostCount} compareLabel={compareData.rangeLabel} invert />
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300">
                    Conversão
                    <DeltaBadge current={winRate} previous={compareData.winRate} compareLabel={compareData.rangeLabel} format="percent" />
                  </span>
                </div>
              </div>
            )}
          </div>
          {/* Grid de 6 (não flex-wrap nem grid-cols-2) de propósito — são
              sempre exatamente 5 stats fixos (não uma lista dinâmica), então
              dá pra travar o desenho hard-coded: os 3 primeiros com 2/6
              (fecham a 1ª fileira, 2+2+2=6) e os 2 últimos com 3/6 (fecham a
              2ª fileira sozinhos, 3+3=6) — 3 em cima, 2 embaixo, as duas
              fileiras SEMPRE cheias, sem vão vazio (pedido explícito) e sem
              depender de flex-wrap decidir quantos cabem por fileira (isso
              variava com a largura disponível e deixava "Vendas líquidas"
              apertado demais quando cabiam 4 por fileira em vez de 3). */}
          <div className="col-span-12 grid grid-cols-1 gap-5 lg:col-span-8 lg:grid-cols-6">
            <Stat
              label="Vendas líquidas"
              value={formatCurrency(wonTotalValue)}
              hint={`${wonCount} negócio${wonCount === 1 ? "" : "s"} fechado${wonCount === 1 ? "" : "s"} no período`}
              emphasize
              delta={<DeltaBadge current={wonTotalValue} previous={compareData?.wonTotalValue ?? null} compareLabel={compareData?.rangeLabel} format="currency" />}
              className="lg:col-span-2"
            />
            {/* Pedido explícito: card próprio ao lado de "Vendas líquidas" —
                mesmo período/escopo/funil, só troca Deal.value por
                Deal.grossValue na soma (ver wonGrossTotalValue em
                lib/reports/commercial-data.ts). Sem `emphasize` de
                propósito — esse destaque (fundo/borda esmeralda) é
                reservado a UM card só (ver comentário em Stat mais abaixo),
                senão os dois lado a lado tiram o destaque um do outro. */}
            <Stat
              label="Vendas brutas"
              value={formatCurrency(wonGrossTotalValue)}
              hint={`${wonCount} negócio${wonCount === 1 ? "" : "s"} fechado${wonCount === 1 ? "" : "s"} no período`}
              delta={<DeltaBadge current={wonGrossTotalValue} previous={compareData?.wonGrossTotalValue ?? null} compareLabel={compareData?.rangeLabel} format="currency" />}
              className="lg:col-span-2"
            />
            <Stat
              label="Ticket médio"
              value={wonCount > 0 ? formatCurrency(avgWonValue) : "—"}
              delta={<DeltaBadge current={avgWonValue} previous={compareData?.avgWonValue ?? null} compareLabel={compareData?.rangeLabel} format="currency" />}
              className="lg:col-span-2"
            />
            <Stat
              label="Pipeline em aberto"
              value={formatCurrency(openTotalValue)}
              hint={`${openCount} negócios · agora`}
              className="lg:col-span-3"
            />
            <Stat
              label="Negócios decididos"
              value={String(closedCount)}
              hint={`${wonCount} ganho${wonCount === 1 ? "" : "s"} · ${lostCount} perdido${lostCount === 1 ? "" : "s"} no período`}
              delta={
                compareData ? (
                  <DeltaBadge current={closedCount} previous={compareData.closedCount} compareLabel={compareData.rangeLabel} />
                ) : closedCount > 0 ? (
                  <ConversionBadge rate={winRate} />
                ) : null
              }
              className="lg:col-span-3"
            />
          </div>
        </div>
        <p className="text-xs text-neutral-400 dark:text-neutral-500">
          Ganhos e perdidos consideram o período selecionado acima; pipeline em aberto sempre reflete o momento atual.
        </p>
      </section>

      {/* ─── Ranking do time — consultor vê só a própria posição no hero;
           supervisor vê o ranking da própria equipe; gerente/dono veem tudo.
           Pedido explícito: "deixar em uma posição mais privilegiada" — uma
           das informações mais importantes do relatório, então sobe pra
           logo depois da Visão geral, antes de Faturamento por tipo de
           crédito e Funil (só estavam mais acima antes por ordem histórica
           de quando cada seção foi escrita, nunca por prioridade real). ── */}
      {/* Consultor também vê a seção — mas o escopo dele (getDealScope) é só
          ele mesmo, então cada card traz apenas os PRÓPRIOS números (nunca os
          de colegas): pedido explícito, "cada consultor deve ver quantas
          tarefas e tudo o que ele fez". */}
      </CommercialGuideSection>

      <CommercialGuideSection topic="equipe">
      <section className="space-y-6">
        <SectionHeading
          eyebrow={isMember ? "Meu desempenho" : isSupervisor ? "Minha equipe" : "Time"}
          title={isMember ? "O que eu fiz no período" : isSupervisor ? "Ranking da equipe" : "Ranking do time"}
          description={isMember
            ? "Seus resultados no período selecionado."
            : isSupervisor
            ? "Resultados da sua equipe no período."
            : "Vendas, atividade e conversão do time no período."
          }
        />
        <RankingCardsGrid cards={rankingCards} />
      </section>

      {/* ─── Faturamento por tipo de crédito ───────────────────────────── */}
      </CommercialGuideSection>

      <CommercialGuideSection topic="vendas">
      <section className="space-y-4">
        <SectionHeading eyebrow="Vendas" title="Resultado no período" />
        <dl className="grid border-y border-neutral-200 sm:grid-cols-3 sm:divide-x sm:divide-neutral-200 dark:border-neutral-800 dark:sm:divide-neutral-800">
          <div className="min-w-0 px-1 py-4 sm:px-5">
            <dt className="text-sm text-neutral-500 dark:text-neutral-400">Vendas líquidas</dt>
            <dd className="mt-1 flex flex-wrap items-center gap-2 break-words text-xl font-semibold tabular-nums text-emerald-700 sm:text-2xl dark:text-emerald-400">
              {formatCurrency(wonTotalValue)}
              <DeltaBadge current={wonTotalValue} previous={compareData?.wonTotalValue ?? null} compareLabel={compareData?.rangeLabel} format="currency" />
            </dd>
          </div>
          <div className="min-w-0 border-t border-neutral-200 px-1 py-4 sm:border-t-0 sm:px-5 dark:border-neutral-800">
            <dt className="text-sm text-neutral-500 dark:text-neutral-400">Vendas brutas</dt>
            <dd className="mt-1 flex flex-wrap items-center gap-2 break-words text-xl font-semibold tabular-nums text-neutral-900 sm:text-2xl dark:text-neutral-100">
              {formatCurrency(wonGrossTotalValue)}
              <DeltaBadge current={wonGrossTotalValue} previous={compareData?.wonGrossTotalValue ?? null} compareLabel={compareData?.rangeLabel} format="currency" />
            </dd>
          </div>
          <div className="min-w-0 border-t border-neutral-200 px-1 py-4 sm:border-t-0 sm:px-5 dark:border-neutral-800">
            <dt className="text-sm text-neutral-500 dark:text-neutral-400">Ticket médio</dt>
            <dd className="mt-1 flex flex-wrap items-center gap-2 break-words text-xl font-semibold tabular-nums text-neutral-900 sm:text-2xl dark:text-neutral-100">
              {wonCount > 0 ? formatCurrency(avgWonValue) : "—"}
              <DeltaBadge current={avgWonValue} previous={compareData?.avgWonValue ?? null} compareLabel={compareData?.rangeLabel} format="currency" />
            </dd>
          </div>
        </dl>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">{wonCount} {wonCount === 1 ? "negócio ganho" : "negócios ganhos"}</p>
      </section>
      {creditTypeBreakdown.length > 0 && (
        <section className="space-y-6">
          <SectionHeading
            eyebrow="Carteira"
            title="Faturamento por tipo de crédito"
            description="Imóvel e veículo têm ticket e ciclo de decisão bem diferentes — vale ver o que puxa o resultado."
          />
          <div className="grid grid-cols-12 items-start gap-5">
            <div className="card col-span-12 p-6 lg:col-span-5">
              <DonutChart
                slices={creditTypeBreakdown.map((c) => ({ label: c.label, value: c.value, color: c.color }))}
                centerValue={formatCurrency(creditTypeTotalValue)}
                centerLabel="faturamento"
              />
            </div>
            <div className="card col-span-12 overflow-x-auto p-6 lg:col-span-7">
              {compareData && (
                <p className="mb-3 text-[11px] text-neutral-400 dark:text-neutral-500">
                  Comparando com o período selecionado: {compareData.rangeLabel}
                </p>
              )}
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-neutral-200 text-left text-xs text-neutral-400 dark:border-neutral-800 dark:text-neutral-500">
                    <th className="pb-2 font-medium">Tipo</th>
                    <th className="pb-2 text-right font-medium">Negócios</th>
                    <th className="pb-2 text-right font-medium">Faturamento</th>
                    <th className="pb-2 text-right font-medium">Ticket médio</th>
                  </tr>
                </thead>
                <tbody>
                  {creditTypeBreakdown.map((c) => (
                    <tr key={c.key} className="border-b border-neutral-100 last:border-0 dark:border-neutral-800">
                      <td className="py-2.5 font-medium text-neutral-900 dark:text-neutral-100">
                        <span className="inline-flex items-center gap-2">
                          <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: c.color }} />
                          {c.label}
                        </span>
                      </td>
                      <td className="py-2.5 text-right tabular-nums text-neutral-700 dark:text-neutral-300">{c.count}</td>
                      <td className="py-2.5 text-right tabular-nums text-neutral-700 dark:text-neutral-300">
                        <span className="inline-flex items-center gap-1.5">
                          {formatCurrency(c.value)}
                          {c.compareValue != null && (
                            <DeltaBadge current={c.value} previous={c.compareValue} compareLabel={compareData?.rangeLabel} format="currency" />
                          )}
                        </span>
                      </td>
                      <td className="py-2.5 text-right tabular-nums text-neutral-700 dark:text-neutral-300">
                        {formatCurrency(c.avgValue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* ─── Funil e evolução ───────────────────────────────────────── */}
      </CommercialGuideSection>

      <CommercialGuideSection topic="funil">
      <section className="space-y-6">
        <SectionHeading eyebrow="Funil" title="Onde estão os negócios" />
        <div className="grid grid-cols-12 items-start gap-5">
          <div className="card col-span-12 p-5 sm:p-6 lg:col-span-7">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-neutral-100 pb-4 dark:border-neutral-800">
              <div>
                <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">Em aberto agora</h3>
                <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">{activePipeline?.name ?? "Funil de vendas"}</p>
              </div>
              <span className="text-sm font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">
                {openInActivePipeline.toLocaleString("pt-BR")} {openInActivePipeline === 1 ? "negócio" : "negócios"}
              </span>
            </div>
            {openInActivePipeline === 0 ? (
              <div className="flex min-h-52 flex-col items-start justify-center gap-2 py-6">
                <p className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">Nenhum negócio aberto neste funil</p>
                <p className="max-w-md text-sm text-neutral-500 dark:text-neutral-400">Esta é a situação atual; o período selecionado não muda os negócios em aberto.</p>
                <Link href="/pipeline" className="mt-2 text-sm font-semibold text-brand hover:underline">Abrir pipeline</Link>
              </div>
            ) : (
              <div className="mt-5">
                <FunnelChart
                  stages={stageData.map((s) => ({
                    id: s.id,
                    label: s.name,
                    count: s.count,
                    value: s.value,
                    color: s.color,
                    advanced: s.advanced,
                    won: s.won,
                    lost: s.lost,
                  }))}
                  variant="snapshot"
                  openTotal={openInActivePipeline}
                />
              </div>
            )}
          </div>
          <div className="card col-span-12 p-5 sm:p-6 lg:col-span-5">
            <div className="border-b border-neutral-100 pb-4 dark:border-neutral-800">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">Valor ganho</h3>
                  <p className="mt-0.5 text-xs text-neutral-500 dark:text-neutral-400">Evolução de fechamentos no período</p>
                </div>
                <div className="flex items-center gap-1.5">
                  {compareData && (
                    <DeltaBadge
                      current={wonTotalValue}
                      previous={compareData.wonTotalValue}
                      compareLabel={compareData.rangeLabel}
                      format="currency"
                    />
                  )}
                  <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400">
                    {wonCount.toLocaleString("pt-BR")} {wonCount === 1 ? "fechamento" : "fechamentos"}
                  </span>
                </div>
              </div>
              {hasWonTrend && (
                <div className="mt-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                  <p className="text-2xl font-bold tracking-tight tabular-nums text-neutral-900 dark:text-neutral-100">
                    {formatCurrency(wonTotalValue)}
                  </p>
                  {wonCount > 0 && (
                    <p className="text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
                      Ticket médio <span className="font-semibold text-neutral-700 dark:text-neutral-200">{formatCurrency(avgWonValue)}</span>
                    </p>
                  )}
                </div>
              )}
            </div>
            {hasWonTrend ? (
              <div className="mt-4"><DrillableTrendChart dailyData={revenueTrendDaily} ytdDailyData={revenueTrendYtdDaily} /></div>
            ) : (
              <div className="flex min-h-52 flex-col items-start justify-center gap-2 py-6">
                <p className="text-2xl font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">R$ 0,00</p>
                <p className="text-sm text-neutral-500 dark:text-neutral-400">Nenhum valor ganho com os filtros atuais.</p>
              </div>
            )}
            {hasWonTrend && (
              <div className="mt-6 border-t border-neutral-100 pt-5 dark:border-neutral-800">
                <WeekdayHeatmap dailyData={revenueTrendDaily} />
              </div>
            )}
          </div>
        </div>
      </section>

      {/* ─── Atividade da equipe (só Dono/Gerente) ─────────────────────── */}
      </CommercialGuideSection>

      <CommercialGuideSection topic="equipe">
      {isManager && showTeamActivity && (
        <section className="space-y-6">
          <SectionHeading
            eyebrow="Equipe"
            title="Atividade da equipe"
            description="Tempo com a aba do CRM em primeiro plano e quantidade de alterações no período — visível só pra Dono e Gerente. Mede a aba aberta, não clique/teclado: não exige foco da janela no sistema, então uma aba deixada aberta sem uso ainda soma tempo."
          />
          <div className="grid grid-cols-12 gap-5">
            <div className="card col-span-12 p-6 md:col-span-6">
              <div className="mb-5 flex items-center gap-2">
                <Clock className="h-4 w-4 text-neutral-400 dark:text-neutral-500" strokeWidth={2} />
                <h3 className="text-sm font-medium text-neutral-900 dark:text-neutral-100">Tempo com o CRM aberto</h3>
              </div>
              {crmTimeRanking.length === 0 ? (
                <p className="py-8 text-center text-sm text-neutral-500 dark:text-neutral-400">Sem uso registrado nesse período.</p>
              ) : (
                <div role="list" aria-label="Tempo ativo por pessoa" className="space-y-4">
                  {crmTimeRanking.map((entry, index) => {
                    const percent = Math.max(3, Math.round(((entry.barValue ?? 0) / (crmTimeRanking[0]?.barValue || 1)) * 100));
                    return (
                      <div key={entry.id} role="listitem" className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2">
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="w-5 shrink-0 text-right text-sm tabular-nums text-neutral-500 dark:text-neutral-400">{index + 1}</span>
                          <Avatar name={entry.name} src={entry.photoUrl} size="sm" />
                          <span className="truncate text-sm font-medium text-neutral-900 dark:text-neutral-100">{entry.name}</span>
                        </div>
                        <span className="text-base font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">{entry.primaryValue}</span>
                        <div className="col-span-2 ml-8 h-2 overflow-hidden rounded-full bg-neutral-100 dark:bg-neutral-800">
                          <div
                            role="progressbar"
                            aria-label={`Tempo de ${entry.name} comparado ao maior tempo do período`}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={percent}
                            className="h-full rounded-full bg-brand transition-[width] duration-500 ease-smooth"
                            style={{ width: `${percent}%` }}
                          />
                        </div>
                        <span className="col-span-2 ml-8 text-sm text-neutral-500 dark:text-neutral-400">{entry.secondaryValue}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <div className="card col-span-12 p-6 md:col-span-6">
              <div className="mb-5 flex items-center gap-2">
                <Activity className="h-4 w-4 text-neutral-400 dark:text-neutral-500" strokeWidth={2} />
                <h3 className="text-sm font-medium text-neutral-900 dark:text-neutral-100">Mais alterações</h3>
              </div>
              {crmChangesRanking.length === 0 ? (
                <p className="py-8 text-center text-sm text-neutral-500 dark:text-neutral-400">Nenhuma alteração registrada nesse período.</p>
              ) : (
                <div role="list" aria-label="Alterações por pessoa" className="space-y-4">
                  {crmChangesRanking.map((entry, index) => {
                    const percent = Math.max(3, Math.round(((entry.barValue ?? 0) / (crmChangesRanking[0]?.barValue || 1)) * 100));
                    return (
                      <div key={entry.id} role="listitem" className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2">
                        <div className="flex min-w-0 items-center gap-3">
                          <span className="w-5 shrink-0 text-right text-sm tabular-nums text-neutral-500 dark:text-neutral-400">{index + 1}</span>
                          <Avatar name={entry.name} src={entry.photoUrl} size="sm" />
                          <span className="truncate text-sm font-medium text-neutral-900 dark:text-neutral-100">{entry.name}</span>
                        </div>
                        <span className="text-base font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">{entry.barValue?.toLocaleString("pt-BR")}</span>
                        <div className="col-span-2 ml-8 h-2 overflow-hidden rounded-full bg-neutral-100 dark:bg-neutral-800">
                          <div
                            role="progressbar"
                            aria-label={`${entry.barValue?.toLocaleString("pt-BR")} alterações de ${entry.name}`}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={percent}
                            className="h-full rounded-full bg-brand transition-[width] duration-500 ease-smooth"
                            style={{ width: `${percent}%` }}
                          />
                        </div>
                        <span className="col-span-2 ml-8 text-sm text-neutral-500 dark:text-neutral-400">{entry.secondaryValue}</span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <TeamActivityList members={teamActivityList} />
        </section>
      )}

      {/* ─── Cargo do lead ──────────────────────────────────────────── */}
      </CommercialGuideSection>

      <CommercialGuideSection topic="funil">
      {jobTitleBreakdown.length > 0 && (
        <section className="space-y-6">
          <SectionHeading
            eyebrow="Perfil do lead"
            title="Conversão por cargo"
            description="Quais cargos mais fecham negócio no período — ajuda a saber onde focar a prospecção."
          />
          <JobTitleRanking rows={jobTitleBreakdown} />
        </section>
      )}

      {/* ─── Origem do lead — mesmo componente de ranking de cima (ele é
          genérico: label/ganhos/perdidos/valor/conversão), só que agrupado
          por Contact.source em vez de cargo. */}
      {sourceBreakdown.length > 0 && (
        <section className="space-y-6">
          <SectionHeading
            eyebrow="Perfil do lead"
            title="Conversão por origem"
            description="De onde vêm as vendas (não só os contatos) — Anúncios, Reobote, Próprio, Outros… conforme cadastrado em Configurações → Origens."
          />
          <JobTitleRanking rows={sourceBreakdown} />
        </section>
      )}

      {/* ─── Motivos de perda ───────────────────────────────────────── */}
      {lostCount > 0 && (
        <section className="space-y-6">
          <SectionHeading eyebrow="Perdas" title={`Por que perdemos negócios (${lostCount} ao todo)`} />
          <div className="card p-6">
            {compareData && (
              <p className="mb-3 text-[11px] text-neutral-400 dark:text-neutral-500">
                Comparando com o período selecionado: {compareData.rangeLabel}
              </p>
            )}
            {lossBreakdown.length === 0 ? (
              <EmptyState icon={XCircle} title="Nenhum motivo registrado" />
            ) : (
              <div className="space-y-2.5">
                {lossBreakdown.map((l) => (
                  <BarRow
                    key={l.id}
                    label={l.label}
                    value={l.count}
                    max={maxLossCount}
                    displayValue={String(l.count)}
                    wrapLabel
                    extra={
                      l.compareCount != null ? (
                        <DeltaBadge current={l.count} previous={l.compareCount} compareLabel={compareData?.rangeLabel} invert />
                      ) : undefined
                    }
                  />
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* ─── WhatsApp — consultor vê só o próprio card; gerente/dono veem todos ── */}
      </CommercialGuideSection>

      <CommercialGuideSection topic="whatsapp">
      {sellerWhatsappCards.length === 0 && (
        <p className="py-10 text-center text-sm text-neutral-500 dark:text-neutral-400">Nenhum WhatsApp pessoal neste filtro.</p>
      )}
      {sellerWhatsappCards.length > 0 && (
        <section className="space-y-6">
          <SectionHeading
            eyebrow="WhatsApp"
            title="Resultado por consultor"
            description="Envios, respostas e conversão no período."
          />
          <WhatsappSellerRanking
            sellers={sellerWhatsappCards.filter((w) => isManager || isSupervisor || w.userId === userId)}
          />

          {whatsappInstances.length > 0 && (
            <div className="card overflow-x-auto p-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-sm font-medium text-neutral-900 dark:text-neutral-100">Instabilidade de número (risco de banimento)</h3>
                <span className="inline-flex items-baseline gap-1.5 text-sm" title="Cada uma é uma sessão ao vivo no servidor Evolution — sinal antecipado de carga antes de sentir lentidão de verdade">
                  <span className="font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">{connectedEvolutionCount}</span>
                  <span className="text-xs text-neutral-400 dark:text-neutral-500">
                    conexão{connectedEvolutionCount === 1 ? "" : "ões"} Evolution ativa{connectedEvolutionCount === 1 ? "" : "s"}
                  </span>
                </span>
              </div>
              <p className="mt-1 text-xs text-neutral-400 dark:text-neutral-500">
                Instância que caiu {RISK_THRESHOLD}+ vezes numa janela de 7 dias entra automaticamente em risco (a
                campanha que dispara por ela é pausada sozinha) — a tabela abaixo só mostra quem já tem alguma queda
                recente, pra acompanhar antes de virar risco de verdade.
              </p>
              {instabilityRows.length === 0 ? (
                <p className="mt-4 text-sm text-neutral-400 dark:text-neutral-500">Nenhuma instância com queda recente agora.</p>
              ) : (
              <table className="mt-4 w-full text-sm">
                <thead>
                  <tr className="border-b border-neutral-200 text-left text-xs text-neutral-400 dark:border-neutral-800 dark:text-neutral-500">
                    <th className="pb-2 font-medium">Vendedor</th>
                    <th className="pb-2 font-medium">Número</th>
                    <th className="pb-2 text-right font-medium">Quedas (7d)</th>
                    <th className="pb-2 text-right font-medium">Campanhas pausadas</th>
                    <th className="pb-2 text-right font-medium">Msgs de campanha (7d)</th>
                    <th className="pb-2 text-right font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {instabilityRows.map((r) => (
                    <tr key={r.userId} className="border-b border-neutral-100 last:border-0 dark:border-neutral-800">
                      <td className="py-2.5 font-medium text-neutral-900 dark:text-neutral-100">{r.name}</td>
                      <td className="py-2.5 text-neutral-500 dark:text-neutral-400">
                        {r.phoneNumber ?? "—"} <span className="text-xs text-neutral-400 dark:text-neutral-500">({r.provider})</span>
                      </td>
                      <td className="py-2.5 text-right tabular-nums text-neutral-700 dark:text-neutral-300">{r.recentDisconnectCount}</td>
                      <td className="py-2.5 text-right tabular-nums text-neutral-700 dark:text-neutral-300">{r.pausedCampaigns}</td>
                      <td className="py-2.5 text-right tabular-nums text-neutral-700 dark:text-neutral-300">{r.recentCampaignSent}</td>
                      <td className="py-2.5 text-right">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                            r.atRisk
                              ? "bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-400"
                              : "bg-amber-50 text-amber-700 dark:bg-amber-500/10 dark:text-amber-400"
                          }`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${r.atRisk ? "bg-red-500" : "bg-amber-500"}`} />
                          {r.atRisk ? "Em risco" : "Observar"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              )}
            </div>
          )}

          {scriptBreakdown.length > 0 && (
            <div className="grid grid-cols-12 gap-5">
              <div className="card col-span-12 overflow-x-auto p-6 lg:col-span-6">
                <h3 className="text-sm font-medium text-neutral-900 dark:text-neutral-100">Prospecção fria por script</h3>
                <table className="mt-4 w-full text-sm">
                  <thead>
                    <tr className="border-b border-neutral-200 text-left text-xs text-neutral-400 dark:border-neutral-800 dark:text-neutral-500">
                      <th className="pb-2 font-medium">Script</th>
                      <th className="pb-2 text-right font-medium">Enviadas</th>
                      <th className="pb-2 text-right font-medium">Responderam</th>
                      <th className="pb-2 text-right font-medium">Taxa</th>
                    </tr>
                  </thead>
                  <tbody>
                    {scriptBreakdown.map((s) => (
                      <tr key={s.id} className="border-b border-neutral-100 last:border-0 dark:border-neutral-800">
                        <td className="py-2.5 font-medium text-neutral-900 dark:text-neutral-100" title={s.preview ?? undefined}>{s.name}</td>
                        <td className="py-2.5 text-right tabular-nums text-neutral-700 dark:text-neutral-300">{s.sent}</td>
                        <td className="py-2.5 text-right tabular-nums text-neutral-700 dark:text-neutral-300">{s.replied}</td>
                        <td className="py-2.5 text-right tabular-nums text-neutral-700 dark:text-neutral-300">{s.replyRate}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="card col-span-12 overflow-x-auto p-6 lg:col-span-6">
                <h3 className="text-sm font-medium text-neutral-900 dark:text-neutral-100">Prospecção fria por cargo</h3>
                <table className="mt-4 w-full text-sm">
                  <thead>
                    <tr className="border-b border-neutral-200 text-left text-xs text-neutral-400 dark:border-neutral-800 dark:text-neutral-500">
                      <th className="pb-2 font-medium">Cargo</th>
                      <th className="pb-2 text-right font-medium">Enviadas</th>
                      <th className="pb-2 text-right font-medium">Responderam</th>
                      <th className="pb-2 text-right font-medium">Taxa</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cargoBreakdown.map((c) => (
                      <tr key={c.label} className="border-b border-neutral-100 last:border-0 dark:border-neutral-800">
                        <td className="py-2.5 font-medium text-neutral-900 dark:text-neutral-100">{c.label}</td>
                        <td className="py-2.5 text-right tabular-nums text-neutral-700 dark:text-neutral-300">{c.sent}</td>
                        <td className="py-2.5 text-right tabular-nums text-neutral-700 dark:text-neutral-300">{c.replied}</td>
                        <td className="py-2.5 text-right tabular-nums text-neutral-700 dark:text-neutral-300">{c.replyRate}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <p className="text-xs text-neutral-400 dark:text-neutral-500">
            Conversão em venda = percentual dos contatos organicamente contatados que fecharam negócio dentro do período
            do filtro. Não significa que uma mensagem específica virou venda; é o resultado final do contato. Geral =
            conversa fora de negócio. Prospecção fria = disparo em massa via Campanhas; possível negociação é o lead que
            já respondeu mais de {COLD_POSSIBLE_DEAL_MIN_REPLIES} mensagens desde o disparo e ainda não virou negócio.
            Prospecção manual = a primeira mensagem de uma thread nova foi sua e hoje ela tem negócio. Conversas de
            negócio = toda troca de contato já vinculado a um negócio. Alguns tempos dependem da conversa completa.
          </p>
        </section>
      )}
      </CommercialGuideSection>
      </CommercialGuide>
    </div>
  );
}

function SectionHeading({ eyebrow, title, description }: { eyebrow: string; title: string; description?: string }) {
  return (
    <div>
      <p className="text-[11px] font-semibold tracking-[0.14em] text-neutral-400 uppercase dark:text-neutral-500">
        {eyebrow}
      </p>
      <h2 className="mt-1 text-lg font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">{title}</h2>
      {description && <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">{description}</p>}
    </div>
  );
}

/** `emphasize`: destaque visual (fundo/borda esmeralda, valor maior) — reservado
 * pra UM stat só (hoje "Vendas líquidas", antes chamado "Total ganho"), pra
 * continuar chamando atenção; virar padrão em todo card tiraria o próprio
 * destaque (por isso "Vendas brutas", ao lado, não usa).
 * `delta`: badge opcional de variação vs período anterior (ver DeltaBadge). */
function Stat({ label, value, hint, emphasize, delta, className = "" }: { label: string; value: string; hint?: string; emphasize?: boolean; delta?: ReactNode; className?: string }) {
  if (emphasize) {
    return (
      <div className={`card border-emerald-200 bg-emerald-50 p-5 dark:border-emerald-900/60 dark:bg-emerald-500/10 ${className}`}>
        <div className="flex items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 text-sm font-medium text-emerald-700 dark:text-emerald-400">
            <Wallet className="h-4 w-4 shrink-0" strokeWidth={2} />
            {label}
          </p>
          {delta}
        </div>
        <p className="mt-2 text-3xl font-bold tabular-nums text-emerald-700 dark:text-emerald-400">{value}</p>
        {hint && <p className="mt-1 text-xs text-emerald-700/70 dark:text-emerald-400/70">{hint}</p>}
      </div>
    );
  }
  return (
    <div className={`card p-5 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm text-neutral-500 dark:text-neutral-400">{label}</p>
        {delta}
      </div>
      <p className="mt-2 text-2xl font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">{value}</p>
      {hint && <p className="mt-1 text-xs text-neutral-400 dark:text-neutral-500">{hint}</p>}
    </div>
  );
}

/**
 * Taxa de conversão (ganhos ÷ decididos, mesmo winRate já usado no centro do
 * donut "Negócios por status" e nos Insights automáticos — nunca um cálculo
 * duplicado à parte) ao lado do total de "Negócios decididos". Mesmas 2
 * faixas de leitura já usadas em auto-insights.tsx (≥60% positivo, <20%
 * alerta) — não invento um 3º limiar novo só pra esse badge, meio-termo fica
 * neutro/cinza, sem alarme nem elogio.
 */
function ConversionBadge({ rate }: { rate: number }) {
  const tone =
    rate >= 60
      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400"
      : rate < 20
        ? "bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-400"
        : "bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400";
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${tone}`}>
      <Percent className="h-3 w-3" strokeWidth={2.5} />
      {rate}% conversão
    </span>
  );
}

/**
 * Um bloco da barra de filtros: rótulo pequeno em cima e os controles
 * embaixo. Celular: grade de 2 colunas (cada controle preenche a célula —
 * ver as classes `w-full sm:w-…` de cada filtro); a partir de sm, fileira
 * que quebra de linha, cada controle com a própria largura.
 */
function FilterGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-[11px] font-semibold tracking-[0.14em] text-neutral-400 uppercase dark:text-neutral-500">{label}</p>
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">{children}</div>
    </div>
  );
}
