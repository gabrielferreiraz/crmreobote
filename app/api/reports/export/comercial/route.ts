import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/require-role";
import { runWithTenant } from "@/lib/tenant-context";
import { getCurrentUserArea } from "@/lib/user-area";
import type { DealScope } from "@/lib/team-scope";
import { dealScopeWhere } from "@/lib/deals/split";
import { computeDealShares, shareOfValue } from "@/lib/deals/split-shares";
import { getCommercialReportData } from "@/lib/reports/commercial-data";
import { seesOrganizationWideCommercialReport } from "@/lib/reports/scope";
import { dealTagWhere, normalizeReportTags } from "@/lib/reports/tags";
import { normalizeReportPeople } from "@/lib/reports/people-filter";
import { guardReportExport } from "@/lib/reports/export-guard";
import { day, fromDisplay, int, money, percent, xlsxResponse, type Cell, type ReportSheet } from "@/lib/reports/xlsx";
import type { LeaderboardEntry } from "@/components/leaderboard";
import { normalizeDateKeyRange } from "@/lib/date-ranges";
import { brazilDateKey } from "@/lib/timezone";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const DEAL_LIMIT = 20_000;
const SITUACAO_LABELS: Record<string, string> = { todos: "Ativos e inativos", ativos: "Só ativos", inativos: "Só inativos" };

/** Relatório comercial em Excel, com os mesmos filtros e o mesmo alcance da tela (ver relatorios/page.tsx). */
export async function GET(req: Request) {
  const access = await requireRole(["OWNER", "MANAGER", "SUPERVISOR", "MEMBER"]);
  if (!access.ok) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });
  const area = await getCurrentUserArea();
  const orgWide = seesOrganizationWideCommercialReport(area);
  if (area && area !== "VENDAS" && !orgWide) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });

  const session = (await auth())!;
  const { organizationId, userId, role } = access;
  const limited = await guardReportExport(req, { organizationId, userId, name: session.user.name ?? "—" }, "comercial");
  if (limited) return limited;

  const params = new URL(req.url).searchParams;
  const rangeParam = params.get("range") === "all" ? "all" : undefined;
  const range = rangeParam ? null : normalizeDateKeyRange(params.get("from") ?? undefined, params.get("to") ?? undefined);
  const compareRange = normalizeDateKeyRange(params.get("compareFrom") ?? undefined, params.get("compareTo") ?? undefined);
  const data = await getCommercialReportData({
    organizationId,
    userId,
    session,
    pipelineIdParam: params.get("pipelineId") ?? undefined,
    fromParam: range?.from,
    toParam: range?.to,
    rangeParam,
    whoParams: normalizeReportPeople(params.getAll("who")),
    situacaoParam: params.get("situacao") ?? undefined,
    tagParams: normalizeReportTags(params.getAll("tag")),
    compareParam: params.get("compare") ?? undefined,
    compareFromParam: compareRange?.from,
    compareToParam: compareRange?.to,
    orgWide,
    topic: "all",
  });

  const scope: DealScope = data.effectiveScope;
  const inScope = scope.type === "owners" ? new Set(scope.ownerIds) : null;
  const deals = await runWithTenant(organizationId, () =>
    prisma.deal.findMany({
      where: {
        AND: [
          { organizationId, status: { in: ["WON", "LOST"] } },
          dealScopeWhere(scope),
          data.pipelineFilter,
          dealTagWhere(data.tags),
          data.rangeFromIso || data.rangeToIso
            ? {
                closedAt: {
                  ...(data.rangeFromIso ? { gte: new Date(data.rangeFromIso) } : {}),
                  ...(data.rangeToIso ? { lte: new Date(data.rangeToIso) } : {}),
                },
              }
            : {},
        ],
      },
      orderBy: [{ closedAt: "desc" }, { id: "desc" }],
      take: DEAL_LIMIT,
      select: {
        status: true,
        name: true,
        value: true,
        grossValue: true,
        creditType: true,
        closedAt: true,
        ownerId: true,
        owner: { select: { name: true } },
        contact: { select: { name: true, source: true, jobTitle: true } },
        pipeline: { select: { name: true } },
        stage: { select: { name: true } },
        lossReason: { select: { label: true } },
        participants: { select: { userId: true, sharePercent: true, user: { select: { name: true } } } },
      },
    }),
  );

  const wonRows: Cell[][] = [];
  const lostRows: Cell[][] = [];
  for (const d of deals) {
    const value = d.value ? Number(d.value) : 0;
    const shares = computeDealShares(d.ownerId, d.participants);
    const names = new Map([[d.ownerId, d.owner.name], ...d.participants.map((p) => [p.userId, p.user.name] as const)]);
    const common: Cell[] = [day(d.closedAt), d.contact.name, d.name, d.owner.name, d.pipeline.name];
    if (d.status === "WON") {
      // Venda dividida: a linha mostra o valor cheio, e "Conta no filtro" a parte de quem está filtrado.
      const counted = inScope
        ? shares.filter((s) => inScope.has(s.userId)).reduce((sum, s) => sum + shareOfValue(value, s.percent), 0)
        : value;
      wonRows.push([
        ...common,
        money(value),
        money(d.grossValue ? Number(d.grossValue) : null),
        money(counted),
        d.participants.length > 0 ? shares.map((s) => `${names.get(s.userId) ?? "—"} ${s.percent}%`).join(" / ") : "",
        d.creditType ?? "",
        d.contact.source ?? "",
        d.contact.jobTitle ?? "",
      ]);
    } else if (!inScope || inScope.has(d.ownerId)) {
      // Perdido conta só pro responsável principal, como nos números da tela.
      lostRows.push([...common, d.stage.name, money(value), d.lossReason?.label ?? "Sem motivo", d.contact.source ?? "", d.contact.jobTitle ?? ""]);
    }
  }

  const compare = data.compareData;
  const summary: Cell[][] = [
    ["Vendas líquidas", money(data.wonTotalValue), compare ? money(compare.wonTotalValue) : null],
    ["Vendas brutas", money(data.wonGrossTotalValue), compare ? money(compare.wonGrossTotalValue) : null],
    ["Negócios ganhos", int(data.wonCount), compare ? int(compare.wonCount) : null],
    ["Ticket médio", money(data.avgWonValue), compare ? money(compare.avgWonValue) : null],
    ["Negócios perdidos", int(data.lostCount), compare ? int(compare.lostCount) : null],
    ["Negócios decididos", int(data.closedCount), compare ? int(compare.closedCount) : null],
    ["Conversão", percent(data.winRate), compare ? percent(compare.winRate) : null],
    ["Negócios em aberto (agora)", int(data.openCount), null],
    ["Valor em aberto (agora)", money(data.openTotalValue), null],
    ["Taxa de comparecimento", percent(data.attendanceRateOverall), null],
    ["Propostas enviadas", int(data.proposalsSummary.sent), null],
    ["Propostas aceitas", int(data.proposalsSummary.accepted), null],
    ["Propostas sem resposta", int(data.proposalsSummary.pending), null],
  ];

  const sheets: ReportSheet[] = [
    { name: "Resumo", headers: ["Indicador", "Período", "Comparação"], rows: summary },
    peopleSheet([
      ["Ganhos", data.dealsClosedRanking],
      ["Encontros", data.meetingsRanking],
      ["Funil", data.funnelActivityRanking],
      ["Tarefas", data.completedTasksRanking],
      ["Comparecimento", data.attendanceRanking],
      ["Conversão", data.conversionRanking],
      ["Propostas", data.proposalsSentRanking],
      ["Conversão de propostas", data.proposalsConversionRanking],
    ]),
  ];
  if (data.showTeamRanking && data.teamRanking.length > 0) {
    sheets.push({
      name: "Equipes",
      headers: ["Equipe", "Negócios", "Valor ganho"],
      rows: data.teamRanking.map((t) => [t.name, fromDisplay(t.primaryValue), fromDisplay(t.details?.[0]?.value)]),
    });
  }
  sheets.push(
    {
      name: "Vendas",
      headers: ["Fechado em", "Cliente", "Negócio", "Responsável", "Funil", "Valor líquido", "Valor bruto", "Conta no filtro", "Divisão", "Tipo de crédito", "Origem", "Cargo"],
      rows: wonRows,
    },
    {
      name: "Perdidos",
      headers: ["Fechado em", "Cliente", "Negócio", "Responsável", "Funil", "Etapa", "Valor", "Motivo", "Origem", "Cargo"],
      rows: lostRows,
    },
    {
      name: "Funil",
      headers: ["Etapa", "Em aberto agora", "Valor em aberto", "Avançaram", "Ganhos", "Perdidos"],
      rows: data.stageData.map((s) => [s.name, int(s.count), money(s.value), int(s.advanced), int(s.won), int(s.lost)]),
    },
    {
      name: "Tipo de crédito",
      headers: ["Tipo", "Negócios", "Faturamento", "Ticket médio", "Comparação"],
      rows: data.creditTypeBreakdown.map((c) => [c.label, int(c.count), money(c.value), money(c.avgValue), money(c.compareValue)]),
    },
    leadSheet("Por cargo", "Cargo", data.jobTitleBreakdown),
    leadSheet("Por origem", "Origem", data.sourceBreakdown),
    {
      name: "Motivos de perda",
      headers: ["Motivo", "Negócios", "Comparação"],
      rows: data.lossBreakdown.map((l) => [l.label, int(l.count), int(l.compareCount)]),
    },
    {
      name: "Ganhos por dia",
      headers: ["Dia", "Valor ganho"],
      rows: data.revenueTrendDaily
        .filter((d) => d.value > 0)
        .map((d) => [{ v: new Date(Date.UTC(d.year, d.month, d.day)), kind: "date" as const }, money(d.value)]),
    },
  );

  // Mesma regra da tela: consultor vê só o próprio card de WhatsApp.
  const isManager = role === "OWNER" || role === "MANAGER" || orgWide;
  const isSupervisor = role === "SUPERVISOR" && !orgWide;
  const sellers = data.sellerWhatsappCards.filter((w) => isManager || isSupervisor || w.userId === userId);
  if (sellers.length > 0) {
    sheets.push({
      name: "WhatsApp",
      headers: ["Consultor", "Enviadas", "Contatos abordados", "Responderam", "Taxa de resposta", "Conversão em venda", "Prospecção fria enviadas", "Prospecção fria responderam", "Prospecção manual enviadas", "Prospecção manual responderam", "Possíveis negociações", "Conversas de negócio", "Resposta nos negócios"],
      rows: sellers.map((w) => [
        w.name, int(w.sent), int(w.contacted), int(w.replied), percent(w.replyRate), percent(w.conversionRate),
        int(w.campaignSent), int(w.campaignReplied), int(w.manualProspectSent), int(w.manualProspectReplied),
        int(w.possibleColdDeals), int(w.deal?.conversations), percent(w.deal?.responseRate),
      ]),
    });
  }
  if (isManager && data.showTeamActivity) {
    sheets.push({
      name: "Uso do CRM",
      headers: ["Pessoa", "Média por dia ativo (minutos)", "Última atividade"],
      rows: data.teamActivityList.map((m) => [m.name, int(Math.round(m.avgSecondsPerActiveDay / 60)), day(m.lastActiveAt)]),
    });
  }

  const effectiveFrom = data.rangeFromIso ? brazilDateKey(new Date(data.rangeFromIso)) : null;
  const effectiveTo = data.rangeToIso ? brazilDateKey(new Date(data.rangeToIso)) : null;
  const people = normalizeReportPeople(params.getAll("who"))
    .map((value) =>
      value.startsWith("team:")
        ? data.teamFilterOptions.find((t) => t.id === value.slice(5))?.name
        : data.memberFilterOptions.find((m) => m.id === value.slice(6))?.name,
    )
    .filter(Boolean)
    .join(", ");
  const filters: [string, string][] = [
    ["Período", effectiveFrom && effectiveTo ? `${brDay(effectiveFrom)} a ${brDay(effectiveTo)}` : "Todo o histórico"],
    ["Funil", data.activePipeline && params.get("pipelineId") ? data.activePipeline.name : "Todos os funis"],
    ["Equipes e consultores", people || "Todos que você enxerga"],
    ["Situação", SITUACAO_LABELS[params.get("situacao") ?? ""] ?? "Padrão"],
    ["Tags", data.tags.join(", ") || "Todas"],
    ["Comparação", compare?.rangeLabel ?? "Desligada"],
  ];
  if (deals.length === DEAL_LIMIT) filters.push(["Atenção", `As abas Vendas e Perdidos trazem só os ${DEAL_LIMIT} negócios mais recentes.`]);

  return xlsxResponse({ filename: "relatorio-comercial", title: "Relatório comercial", filters, sheets });
}

const brDay = (key: string) => key.split("-").reverse().join("/");

function leadSheet(name: string, label: string, rows: { label: string; won: number; lost: number; wonValue: number; winRate: number }[]): ReportSheet {
  return {
    name,
    headers: [label, "Ganhos", "Perdidos", "Valor ganho", "Conversão"],
    rows: rows.map((r) => [r.label, int(r.won), int(r.lost), money(r.wonValue), percent(r.winRate)]),
  };
}

/** Os rankings da tela numa tabela só: uma linha por pessoa, uma coluna por número de cada card. */
function peopleSheet(rankings: [string, LeaderboardEntry[]][]): ReportSheet {
  const columns: string[] = [];
  const people = new Map<string, { name: string; values: Map<string, Cell> }>();
  for (const [title, entries] of rankings) {
    for (const entry of entries) {
      const person = people.get(entry.id) ?? { name: entry.name, values: new Map<string, Cell>() };
      people.set(entry.id, person);
      for (const { label, value } of [{ label: "total", value: entry.primaryValue }, ...(entry.details ?? [])]) {
        const column = `${title}: ${label}`;
        if (!columns.includes(column)) columns.push(column);
        person.values.set(column, fromDisplay(value));
      }
    }
  }
  return {
    name: "Por consultor",
    headers: ["Consultor", ...columns],
    rows: [...people.values()].map((p) => [p.name, ...columns.map((c) => p.values.get(c) ?? null)]),
  };
}
