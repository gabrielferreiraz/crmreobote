import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowUpRight, Briefcase, TrendingUp, Users, Inbox, ArrowRight, Target } from "lucide-react";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { STALE_DEAL_DAYS, STALE_DEAL_ALERT_DAYS } from "@/lib/stale";
import { formatCurrency, formatCurrencyCompact } from "@/lib/format";
import { ACTIVITY_ICON, ACTIVITY_LABEL } from "@/lib/activity-icons";
import { TASK_TYPE_COLOR } from "@/lib/task-icons";
import { getDealScope, scopeWhere, contactScopeWhere } from "@/lib/team-scope";
import { brazilGreeting, brazilStartOfMonth, brazilDateKey } from "@/lib/timezone";
import { resolveAvatarUrlMap } from "@/lib/r2";
import { runWithTenant } from "@/lib/tenant-context";
import { fetchDealsList, countDeals } from "@/lib/deals/list-query";
import { scopeWonDeltas, sumWonDeltas } from "@/lib/deals/split";
import { getCurrentMonthGoalProgress } from "@/lib/goals/suggestion";
import { getOwnConsultantFunnel } from "@/lib/goals/consultant-funnel";
import { ConsultantFunnelDisplay } from "@/components/consultant-funnel-display";
import { countUnreadThreads } from "@/lib/whatsapp/conversations";
import { Avatar } from "@/components/avatar";
import { EmptyState } from "@/components/empty-state";
import { CountUpValue } from "@/components/count-up-value";
import { getCurrentUserArea } from "@/lib/user-area";
import { HomeAdministrativo } from "./home-administrativo";
import { HomeRh } from "./home-rh";
import { StaleDealsList } from "./stale-deals-list";
import { ActionRequiredCard } from "./action-required-card";
import { BirthdaysCard } from "./birthdays-card";
import { MyCouponsCard } from "./my-coupons-card";
import { getContactBirthdays } from "@/lib/birthdays";

// Página renderizada no SERVIDOR (UTC) — toda data/hora exibida precisa do fuso
// da operação, senão a hora da tarefa aparece 4h adiantada (ver lib/timezone.ts).
const BRAZIL_TZ = "America/Campo_Grande";

const STALE_DEALS_PAGE_SIZE = 10;
/** Hoje + os próximos 6 dias — dá tempo de preparar a mensagem sem virar lista longa. */
const BIRTHDAY_WINDOW_DAYS = 7;

/** Each stat tile gets a distinct color identity — makes them scannable at a glance.
 * `bg` virou um degradê de 2 tons da MESMA família (não uma cor nova) — pedido
 * explícito de dar mais sofisticação ao Início sem fugir da identidade de cor
 * de cada métrica; mesma técnica que a barra de etapa do funil logo abaixo já
 * usa (degradê dentro do próprio tom, nunca uma cor emprestada de outro lugar).
 * `glow` é o degradê do CARD em si (pedido explícito: "colocar um degradê
 * nesses cards"), não só do selo do ícone — mesmo par GlassCard+Glow que o
 * dashboard da TV já usa (ver app/tv/tv-view.tsx): uma mancha borrada e
 * suave da cor da própria família, encostada num canto, por baixo do
 * conteúdo. Nunca mexe no `background` do .card em si (glassmorphism
 * compartilhado por toda a tela, ver .card em globals.css) — é uma camada
 * decorativa própria, pra não arriscar mudar a cor de fundo de cada `.card`
 * do sistema inteiro só por causa deste pedido pontual. */
const STAT_COLORS = {
  pipeline: { bg: "bg-gradient-to-br from-brand-light to-brand-light-hover", icon: "text-brand dark:text-brand", glow: "bg-brand" },
  value: {
    bg: "bg-gradient-to-br from-blue-50 to-blue-100 dark:from-blue-500/10 dark:to-blue-500/20",
    icon: "text-blue-600 dark:text-blue-400",
    glow: "bg-blue-400 dark:bg-blue-500",
  },
  // Cinza-azulado (slate) em vez do verde padrão de "ganho" — pedido
  // explícito pro tile "Fechado no mês", pra combinar com o tom do card
  // "Exige ação" logo abaixo em vez do verde-dinheiro genérico de sempre.
  won: {
    bg: "bg-gradient-to-br from-slate-100 to-slate-200 dark:from-slate-500/15 dark:to-slate-500/25",
    icon: "text-slate-600 dark:text-slate-300",
    glow: "bg-slate-400 dark:bg-slate-500",
  },
  clients: {
    bg: "bg-gradient-to-br from-violet-50 to-violet-100 dark:from-violet-500/10 dark:to-violet-500/20",
    icon: "text-violet-600 dark:text-violet-400",
    glow: "bg-violet-400 dark:bg-violet-500",
  },
} as const;

export default async function HomePage() {
  const session = await auth();
  const organizationId = session!.user.organizationId!;
  const userId = session!.user.id;
  const firstName = (session!.user.name ?? "").split(" ")[0] || "";

  // Administrativo (pós-venda) tem um início próprio — sem funil/metas de
  // vendas, que não fazem sentido pra quem não vende (ver conversa que
  // definiu o módulo de Processos).
  const area = await getCurrentUserArea();
  if (area === "RECURSOS_HUMANOS" && session!.user.role !== "OWNER") return <HomeRh firstName={firstName} />;
  // Financeiro vai direto para o que faz o dia todo: parcelas e comissões.
  if (area === "FINANCEIRO") redirect("/comissoes");
  if (area === "ADMINISTRATIVO" || area === "POS_CONTEMPLACAO") return <HomeAdministrativo />;

  return runWithTenant(organizationId, async () => {
  const scope = await getDealScope(organizationId, userId, session!.user.role);
  // eslint-disable-next-line react-hooks/purity -- Server Component executado por requisiÃ§Ã£o
  const nowMs = Date.now();
  const staleBefore = new Date(nowMs - STALE_DEAL_DAYS * 24 * 60 * 60 * 1000);
  const startOfMonth = brazilStartOfMonth();

  const staleDealsParams = { organizationId, scope, status: "OPEN" as const, stageEnteredBefore: staleBefore };
  // "% da meta" no KPI "Fechado no mês" (ver getCurrentMonthGoalProgress) só
  // faz sentido pra quem vê o funil inteiro — meta é sempre organização
  // inteira, dividir um "fechado" já ESCOPADO pela meta do time todo daria
  // uma % sem significado real pra quem não vê tudo (mesma decisão do
  // Pipeline, ver pipeline/page.tsx).
  const isOwnerForGoal = session!.user.role === "OWNER";
  // Funil de Expectativa é SEMPRE o próprio — não respeita escopo de equipe
  // (Supervisor/Gerente/Dono gerenciam em Relatórios → Funil de
  // Expectativa; ver lib/goals/consultant-funnel.ts). Só MEMBER por
  // enquanto, mesmo critério de isOwnerForGoal acima.
  const isMemberForFunnel = session!.user.role === "MEMBER";
  const seesAllBirthdays = session!.user.role === "OWNER";
  const alertBefore = new Date(nowMs - STALE_DEAL_ALERT_DAYS * 24 * 60 * 60 * 1000);

  // TUDO num lote paralelo só. O funil padrão (`pipeline`) era buscado ANTES
  // deste lote, só porque a agregação por etapa filtrava por pipelineId —
  // um degrau de cascata inteiro (≈4,7 idas-e-voltas ao Postgres, medido)
  // antes do trabalho de verdade começar. A agregação agora agrupa por
  // stageId sem filtrar por funil: `stageData` abaixo só percorre as etapas
  // do funil padrão, então etapa de outro funil que venha no resultado é
  // simplesmente ignorada — mesmo número no fim, um degrau a menos.
  const [
    pipeline,
    dealKpis,
    activeClients,
    staleDeals,
    staleDealsCount,
    stageValues,
    upcomingTasks,
    recentActivities,
    semTarefaCount,
    parados14dCount,
    unreadCount,
    goalProgress,
    birthdays,
    overdueTasksCount,
    myCouponRow,
    ownFunnel,
    splitDeltas,
  ] = await Promise.all([
    prisma.pipeline.findFirst({
      where: { organizationId, isDefault: true },
      include: { stages: { orderBy: { order: "asc" } } },
    }),
    prisma.deal.groupBy({
      by: ["status"],
      where: {
        organizationId,
        ...scopeWhere(scope),
        OR: [{ status: "OPEN" }, { status: "WON", closedAt: { gte: startOfMonth } }],
      },
      _sum: { value: true },
      _count: { _all: true },
    }),
    // Antes hardcoded pro usuário logado (responsavelId: userId) — não
    // respeitava escopo de equipe. contactScopeWhere (ver lib/team-scope.ts)
    // segue o mesmo escopo do resto do Início: tudo pro Dono, só a própria
    // carteira do time pra Gerente/Supervisor, só o próprio pro Consultor.
    prisma.contact.count({ where: { organizationId, ...contactScopeWhere(scope) } }),
    fetchDealsList({ ...staleDealsParams, take: STALE_DEALS_PAGE_SIZE, sortDir: "asc" }),
    countDeals(staleDealsParams),
    prisma.deal.groupBy({
      by: ["stageId"],
      where: { organizationId, status: "OPEN", ...scopeWhere(scope) },
      _count: true,
      _sum: { value: true },
    }),
    // `select` em vez de `include: { deal: true, contact: true }` — a tela
    // usa só id/nome dos dois, e `true` traz a linha INTEIRA (negócio tem
    // customFields JSON, motivo de perda, valores...). Bytes reais saindo do
    // Postgres à toa em toda carga do Início.
    prisma.task.findMany({
      where: { organizationId, ownerId: userId, completedAt: null, dueAt: { gte: new Date() } },
      orderBy: { dueAt: "asc" },
      take: 5,
      select: {
        id: true,
        title: true,
        type: true,
        dueAt: true,
        deal: { select: { id: true, name: true } },
        contact: { select: { id: true, name: true } },
      },
    }),
    // Mesmo motivo — e aqui `user: true` trazia o registro inteiro do autor,
    // INCLUSIVE o hash de senha (User.password), pra usar só nome e foto.
    prisma.activity.findMany({
      where: { organizationId, ...(scope.type === "owners" ? { userId: { in: scope.ownerIds } } : {}) },
      orderBy: { createdAt: "desc" },
      take: 6,
      select: {
        id: true,
        type: true,
        body: true,
        createdAt: true,
        user: { select: { id: true, name: true, image: true } },
        deal: { select: { id: true, name: true } },
        contact: { select: { id: true, name: true } },
      },
    }),
    // Card "Exige ação" (ver action-required-card.tsx) — mesmo builder de
    // filtro do Pipeline (countDeals/buildDealsWhere em lib/deals/list-query.ts),
    // nunca duplicado à mão, pra nunca sair de sincronia com o que o link
    // "?filter=..." de cada linha realmente mostra ao chegar lá.
    countDeals({ organizationId, scope, status: "OPEN", hasNoOpenTask: true }),
    countDeals({ organizationId, scope, status: "OPEN", stageEnteredBefore: alertBefore }),
    countUnreadThreads(organizationId, scope, userId),
    isOwnerForGoal ? getCurrentMonthGoalProgress(organizationId) : Promise.resolve(null),
    // Só os clientes DESTE usuário (responsável), não o escopo de equipe do
    // resto do Início — pedido explícito, ver lib/birthdays.ts. Exceção: o
    // Dono vê os de todos (null = sem filtro de responsável).
    getContactBirthdays(organizationId, seesAllBirthdays ? null : userId, BIRTHDAY_WINDOW_DAYS),
    // Atrasadas da própria pessoa — o card "Próximas atividades" só lista as
    // FUTURAS; sem isto, justamente o que mais precisa de atenção sumia do
    // Início (auditoria 09/2026). Só a contagem: a lista inteira está na Agenda.
    prisma.task.count({ where: { organizationId, ownerId: userId, completedAt: null, dueAt: { lt: new Date() } } }),
    // Só os cupons de quem está logado (id da sessão, nunca de parâmetro) — lidos da tabela ConsultantCoupon.
    prisma.consultantCoupon.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { coupons: true },
    }),
    isMemberForFunnel ? getOwnConsultantFunnel(organizationId, userId) : Promise.resolve(null),
    // Venda dividida conta só a parte de quem está no escopo — mesma regra dos Relatórios.
    scopeWonDeltas({ organizationId, scope, filters: { closedAt: { gte: startOfMonth } } }),
  ]);
  const splitTotals = sumWonDeltas(splitDeltas);

  const openKpi = dealKpis.find((row) => row.status === "OPEN");
  const wonKpi = dealKpis.find((row) => row.status === "WON");
  const openDeals = openKpi?._count._all ?? 0;
  const pipelineValue = openKpi?._sum.value ? Number(openKpi._sum.value) : 0;
  const wonThisMonthCount = (wonKpi?._count._all ?? 0) + splitTotals.count;
  const wonThisMonthValue = Number(wonKpi?._sum.value ?? 0) + splitTotals.value;

  const stageData = (pipeline?.stages ?? []).map((stage) => ({
    id: stage.id,
    name: stage.name,
    color: stage.color ?? "#6366f1",
    count: stageValues.find((s) => s.stageId === stage.id)?._count ?? 0,
    value: stageValues.find((s) => s.stageId === stage.id)?._sum.value
      ? Number(stageValues.find((s) => s.stageId === stage.id)!._sum.value)
      : 0,
  }));
  const maxStageValue = Math.max(1, ...stageData.map((s) => s.value));
  const avatarMap = await resolveAvatarUrlMap([...recentActivities.map((a) => a.user.image), session!.user.image]);
  const ownPhotoUrl = session!.user.image ? (avatarMap.get(session!.user.image) ?? null) : null;

  const goalPct =
    goalProgress?.goalValue && goalProgress.goalValue > 0
      ? Math.min(100, Math.round((goalProgress.achievedValue / goalProgress.goalValue) * 100))
      : null;
  const wonHint =
    goalPct !== null
      ? `${goalPct}% da meta de ${formatCurrencyCompact(goalProgress!.goalValue)}`
      : `${wonThisMonthCount} negócio${wonThisMonthCount === 1 ? "" : "s"}`;
  // "Fechado no mês" clicável → Pipeline em Lista, já filtrado pros mesmos
  // negócios que o card soma: status Ganho + fechado a partir do início do
  // mês (mesmo startOfMonth da consulta acima, sem limite superior — igual
  // à consulta, "fechado no futuro" não existe, então closedTo nem precisa
  // existir aqui). Pedido explícito do usuário.
  const wonThisMonthHref = `/pipeline?view=lista&status=WON&closedFrom=${brazilDateKey(startOfMonth)}`;

  return (
    <div className="space-y-6 lg:space-y-8">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-100 lg:text-2xl">
            {greeting()}{firstName ? `, ${firstName}` : ""}
          </h1>
          <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
            Resumo do seu funil e das próximas atividades.
          </p>
        </div>
        <MyCouponsCard coupons={myCouponRow?.coupons ?? 0} />
      </div>

      {/* 2 colunas já a partir do celular (era 1 coluna, cards empilhados em
          fileiras finas de ponta a ponta) — pedido explícito: "cards
          quadrados, um ao lado do outro". sm: fica igual à base agora (era
          o breakpoint que já virava 2 colunas antes), então não repete mais
          — só lg: segue diferente, virando 4. */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        <StatTile icon={Briefcase} label="Negócios abertos" value={openDeals} colorSet={STAT_COLORS.pipeline} />
        <StatTile
          icon={ArrowUpRight}
          label="Pipeline aberto"
          value={pipelineValue}
          format="currency"
          colorSet={STAT_COLORS.value}
        />
        <StatTile
          icon={TrendingUp}
          label="Fechado no mês"
          value={wonThisMonthValue}
          format="currency"
          hint={wonHint}
          colorSet={STAT_COLORS.won}
          href={wonThisMonthHref}
        />
        <StatTile icon={Users} label="Clientes ativos" value={activeClients} colorSet={STAT_COLORS.clients} />
      </div>

      <ActionRequiredCard
        semTarefaCount={semTarefaCount}
        parados14dCount={parados14dCount}
        unreadCount={unreadCount}
      />

      <BirthdaysCard birthdays={birthdays} windowDays={BIRTHDAY_WINDOW_DAYS} showResponsavel={seesAllBirthdays} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="card p-5 lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-medium text-neutral-900 dark:text-neutral-100">Funil de vendas</h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">Distribuição de valor por etapa</p>
            </div>
            <Link
              href="/pipeline"
              className="group inline-flex items-center gap-1 text-xs font-medium text-brand hover:text-brand-hover dark:text-brand dark:hover:text-brand-hover"
            >
              Abrir pipeline <ArrowRight className="h-3 w-3 transition-transform duration-150 group-hover:translate-x-0.5" strokeWidth={2} />
            </Link>
          </div>

          {stageData.length === 0 ? (
            <p className="py-8 text-center text-sm text-neutral-400 dark:text-neutral-500">Nenhum negócio em aberto.</p>
          ) : (
            <div className="space-y-3">
              {/* Celular: nome/contagem + barra + valor todos espremidos numa
                  linha só (w-32 fixo pro bloco do nome) truncava até nome
                  curto ("Prospec...", "Remarke..." — relato explícito, ver
                  print). Abaixo de lg agora empilha em 2 linhas — nome+valor
                  em cima (o nome ganha o resto da largura da linha pra
                  respirar, valor nunca trunca), barra por baixo ocupando a
                  largura inteira do card em vez de espremida no que sobrou.
                  A partir de lg volta pro layout de sempre, 1 linha só —
                  nunca teve relato de problema lá, sobra espaço de sobra. */}
              {stageData.map((stage) => (
                <div key={stage.id} className="flex flex-col gap-1.5 lg:flex-row lg:items-center lg:gap-4">
                  <div className="flex items-center justify-between gap-2 lg:w-32 lg:shrink-0">
                    <span className="flex min-w-0 items-center gap-2 text-sm text-neutral-700 dark:text-neutral-300">
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: stage.color }} />
                      <span className="truncate">{stage.name}</span>
                      <span className="shrink-0 text-neutral-400 dark:text-neutral-500">· {stage.count}</span>
                    </span>
                    <span className="shrink-0 text-right text-sm whitespace-nowrap tabular-nums text-neutral-500 dark:text-neutral-400 lg:hidden">
                      {formatCurrency(stage.value)}
                    </span>
                  </div>
                  <div className="group/bar h-2.5 overflow-hidden rounded-full bg-neutral-100 dark:bg-neutral-800 lg:flex-1">
                    <div
                      className="h-full rounded-full transition-all duration-300 group-hover/bar:opacity-100"
                      style={{
                        width: `${Math.max(4, (stage.value / maxStageValue) * 100)}%`,
                        // Degradê na própria cor da etapa (não uma cor fixa
                        // pra todo mundo) — vai da cor cheia até uma versão
                        // clareada dela mesma, então cada etapa continua
                        // reconhecível pela cor (mesmo código da bolinha ao
                        // lado do nome), só ganha profundidade.
                        background: `linear-gradient(90deg, ${stage.color} 0%, color-mix(in srgb, ${stage.color} 55%, white) 100%)`,
                        opacity: 0.85,
                      }}
                    />
                  </div>
                  <span className="hidden shrink-0 text-right text-sm whitespace-nowrap tabular-nums text-neutral-500 dark:text-neutral-400 lg:block">
                    {formatCurrency(stage.value)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card p-5">
          <h2 className="mb-4 text-sm font-medium text-neutral-900 dark:text-neutral-100">Próximas atividades</h2>
          {overdueTasksCount > 0 && (
            <Link
              href="/agenda"
              className="-mx-2 mb-3 flex items-center justify-between gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-700 transition-colors hover:bg-red-100 dark:bg-red-500/10 dark:text-red-400 dark:hover:bg-red-500/15"
            >
              {overdueTasksCount === 1 ? "1 atividade atrasada" : `${overdueTasksCount} atividades atrasadas`}
              <ArrowRight className="h-4 w-4 shrink-0" strokeWidth={2} />
            </Link>
          )}
          {upcomingTasks.length === 0 ? (
            <p className="py-8 text-center text-sm text-neutral-400 dark:text-neutral-500">Nenhuma tarefa agendada.</p>
          ) : (
            <div className="space-y-1">
              {upcomingTasks.map((task) => {
                return (
                  <Link
                    key={task.id}
                    href={
                      task.deal
                        ? `/negocios/${task.deal.id}?highlightTask=${task.id}`
                        : task.contact
                          ? `/clientes/${task.contact.id}`
                          : "/agenda"
                    }
                    className="-mx-2 flex gap-3 rounded-lg p-2.5 text-sm transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-800/60"
                  >
                    <div className="w-11 shrink-0 text-xs text-neutral-400 dark:text-neutral-500">
                      {task.dueAt && (
                        <>
                          <div className="font-semibold">{new Date(task.dueAt).toLocaleDateString("pt-BR", { day: "2-digit", timeZone: BRAZIL_TZ })}</div>
                          <div className="uppercase">{new Date(task.dueAt).toLocaleDateString("pt-BR", { month: "short", timeZone: BRAZIL_TZ })}</div>
                        </>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-neutral-900 dark:text-neutral-100">{task.title}</p>
                      <p className="truncate text-neutral-500 dark:text-neutral-400">
                        {task.deal?.name ?? task.contact?.name ?? ""}
                        {task.dueAt && ` · ${new Date(task.dueAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: BRAZIL_TZ })}`}
                      </p>
                    </div>
                    <Avatar name={session!.user.name ?? "?"} src={ownPhotoUrl} size="xs" className="shrink-0" />
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Destaque de propósito (borda/fundo da marca, ícone maior) — pedido
          explícito: dar mais atenção a essa funcionalidade no Início, não só
          mais um card neutro entre os outros. Mesmo tratamento visual em
          Relatórios (ver app/(dashboard)/relatorios/page.tsx). */}
      {isMemberForFunnel && ownFunnel && (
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
            goal={ownFunnel.goal}
            expectation={ownFunnel.expectation}
            real={ownFunnel.real}
            businessDays={ownFunnel.businessDays}
          />
        </div>
      )}

      <StaleDealsList
        initialDeals={staleDeals}
        initialTotalCount={staleDealsCount}
        staleBefore={staleBefore.toISOString()}
        staleDays={STALE_DEAL_DAYS}
      />

      <div>
        <h2 className="mb-3 text-sm font-medium text-neutral-700 dark:text-neutral-300">Atividades recentes</h2>
        {recentActivities.length === 0 ? (
          <div className="card">
            <EmptyState icon={Inbox} title="Nenhuma atividade ainda" description="Registre notas, ligações e e-mails a partir de um negócio." />
          </div>
        ) : (
          <div className="space-y-2">
            {recentActivities.map((activity) => {
              const Icon = ACTIVITY_ICON[activity.type] ?? Inbox;
              const colors = TASK_TYPE_COLOR[activity.type] ?? TASK_TYPE_COLOR.OTHER;
              return (
                <Link
                  key={activity.id}
                  href={
                    activity.deal
                      ? `/negocios/${activity.deal.id}?highlightActivity=${activity.id}`
                      : activity.contact
                        ? `/clientes/${activity.contact.id}`
                        : "/pipeline"
                  }
                  className="card flex gap-3 p-3 text-sm transition-all duration-150 hover:shadow-md hover:-translate-y-px dark:hover:shadow-none"
                >
                  <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${colors.bg}`}>
                    <Icon className={`h-4 w-4 ${colors.text}`} strokeWidth={2} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-neutral-800 dark:text-neutral-200">
                      <span className="font-medium">{ACTIVITY_LABEL[activity.type] ?? activity.type}</span>
                      {" — "}
                      {activity.deal?.name ?? activity.contact?.name ?? ""}
                    </p>
                    {activity.body && <p className="mt-1 text-neutral-500 dark:text-neutral-400">{activity.body}</p>}
                    <p className="mt-1.5 flex items-center gap-1.5 text-xs text-neutral-400 dark:text-neutral-500">
                      <Avatar
                        name={activity.user.name}
                        src={activity.user.image ? avatarMap.get(activity.user.image) : null}
                        size="xs"
                      />
                      {activity.user.name} · {activity.createdAt.toLocaleString("pt-BR", { timeZone: BRAZIL_TZ })}
                    </p>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
  });
}

function greeting() {
  return brazilGreeting();
}

function StatTile({
  icon: Icon,
  label,
  value,
  format = "number",
  hint,
  colorSet,
  href,
}: {
  icon: typeof Briefcase;
  label: string;
  value: number;
  format?: "number" | "currency";
  hint?: string;
  colorSet: { bg: string; icon: string; glow: string };
  /** Quando presente, o card inteiro vira link — o hover (sombra + leve
   * elevação) já sugere "clicável" mesmo nos tiles sem href, então isso não
   * muda visual nenhum, só liga a navegação de verdade em quem precisa
   * (pedido explícito: "Fechado no mês" → Pipeline em Lista já filtrado
   * pros mesmos negócios que o número soma). */
  href?: string;
}) {
  const className =
    "card relative block overflow-hidden p-3 transition-all duration-150 hover:shadow-md hover:-translate-y-px dark:hover:shadow-none lg:p-4";
  const content = (
    <>
      {/* Degradê do card em si (pedido explícito) — mancha borrada da cor da
          família, encostada no canto, por baixo do conteúdo (nunca mexe no
          `background` do .card, ver comentário de STAT_COLORS lá em cima). */}
      <div className={`pointer-events-none absolute -top-6 -right-6 h-24 w-24 rounded-full opacity-20 blur-2xl ${colorSet.glow}`} />
      <div className="relative">
        <div className="mb-3 flex items-center justify-between">
          <p className="truncate text-xs font-medium tracking-wide text-neutral-500 uppercase dark:text-neutral-400">{label}</p>
          <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${colorSet.bg}`}>
            <Icon className={`h-4 w-4 ${colorSet.icon}`} strokeWidth={2} />
          </div>
        </div>
        {/* text-base (não mais text-lg) na base — card ficou mais estreito
            (2 colunas desde o celular agora, ver grid acima), sobra menos
            espaço na largura. whitespace-nowrap saiu: se algum valor ainda
            assim não couber numa linha só, quebra pra 2 linhas dentro do
            card em vez de cortar/estourar de lado. */}
        <p className="text-base font-semibold tracking-tight tabular-nums text-neutral-900 dark:text-neutral-100 lg:text-2xl">
          {format === "currency" ? (
            <>
              {/* Card de moeda ficou estreito demais pro valor cheio ("R$
                  645.700.863,00") numa coluna de celular — sm: pra cima
                  (onde a coluna já era mais larga mesmo antes desta mudança,
                  comportamento intocado) mostra o valor cheio; abaixo disso,
                  a versão compacta que já existia pronta pra exatamente isso
                  (ver formatCurrencyCompact/CountUpValue). */}
              <span className="sm:hidden">
                <CountUpValue value={value} format="currency-compact" />
              </span>
              <span className="hidden sm:inline">
                <CountUpValue value={value} format={format} />
              </span>
            </>
          ) : (
            <CountUpValue value={value} format={format} />
          )}
        </p>
        {hint && <p className="mt-1 truncate text-xs text-neutral-400 dark:text-neutral-500">{hint}</p>}
      </div>
    </>
  );

  if (href) {
    return (
      <Link href={href} className={className}>
        {content}
      </Link>
    );
  }
  return <div className={className}>{content}</div>;
}
