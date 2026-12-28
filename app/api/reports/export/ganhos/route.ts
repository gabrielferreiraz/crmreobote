import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/require-role";
import { runWithTenant } from "@/lib/tenant-context";
import { getCurrentMembership } from "@/lib/current-membership";
import { getDealScope, type DealScope } from "@/lib/team-scope";
import { seesOrganizationWideCommercialReport } from "@/lib/reports/scope";
import { ALL_WINS_LIMIT, fetchWonDeals } from "@/lib/reports/won-deals";
import { getWinsOverview } from "@/lib/reports/wins-overview";
import { filterWonDeals, normalizePeriod, periodLabel, rankPeople, searchable } from "@/lib/reports/wins-view";
import { guardReportExport } from "@/lib/reports/export-guard";
import { day, int, money, xlsxResponse, type ReportSheet } from "@/lib/reports/xlsx";
import { brazilDateKey } from "@/lib/timezone";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * "Negócios ganhos" em Excel: a lista de consultores e os negócios do consultor
 * aberto, com os filtros da tela (ver relatorios/ganhos/wins-browser.tsx).
 */
export async function GET(req: Request) {
  const access = await requireRole(["OWNER", "MANAGER", "SUPERVISOR", "MEMBER"]);
  if (!access.ok) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });
  const { organizationId, userId, role } = access;
  const session = (await auth())!;
  const limited = await guardReportExport(req, { organizationId, userId, name: session.user.name ?? "—" }, "de negócios ganhos");
  if (limited) return limited;

  const params = new URL(req.url).searchParams;
  return runWithTenant(organizationId, async () => {
    const membership = await getCurrentMembership();
    const scope: DealScope = seesOrganizationWideCommercialReport(membership?.area)
      ? { type: "all" }
      : await getDealScope(organizationId, userId, role);
    const [people, pipelines] = await Promise.all([
      getWinsOverview(organizationId, scope),
      prisma.pipeline.findMany({ where: { organizationId }, select: { id: true, name: true } }),
    ]);

    const period = normalizePeriod(params.get("periodo"));
    const pipeline = pipelines.find((p) => p.id === params.get("funil"));
    const pipelineId = pipeline?.id ?? "";
    const status = params.get("situacao") === "ativos" || params.get("situacao") === "inativos" ? params.get("situacao") : null;
    const team = params.get("equipe") ?? "";
    const search = (params.get("busca") ?? "").trim();
    const needle = searchable(search);

    const ranked = rankPeople(people, period, pipelineId);
    const listed = ranked.filter(
      ({ person }) =>
        (!team || person.team === team) &&
        (!status || person.active === (status === "ativos")) &&
        (!needle || searchable(`${person.name} ${person.team ?? ""}`).includes(needle)),
    );

    const sheets: ReportSheet[] = [
      {
        name: "Consultores",
        headers: ["Consultor", "Equipe", "Situação", "Negócios", "Valor líquido", "Valor bruto", "Divididos", "Parte nos divididos"],
        rows: listed.map(({ person, totals }) => [
          person.name,
          person.team ?? "",
          person.active ? "Ativo" : "Inativo",
          int(totals.count),
          money(totals.value),
          money(totals.gross),
          int(totals.splitCount),
          money(totals.splitValue),
        ]),
      },
    ];

    const selected = people.find((p) => p.id === params.get("consultor")) ?? ranked[0]?.person;
    const query = (params.get("q") ?? "").trim();
    const onlySplit = params.get("divididos") === "1";
    if (selected) {
      const won = await fetchWonDeals({ organizationId, scope, ownerId: selected.id, take: ALL_WINS_LIMIT });
      const recorte = { period, pipelineId, query, onlySplit };
      let { rows } = filterWonDeals(won?.items ?? [], recorte);
      // "Só divididos" sem nenhum dividido no período: a tela ignora o filtro.
      if (onlySplit && !filterWonDeals(won?.items ?? [], { ...recorte, query: "" }).inPeriod.some((d) => d.split)) {
        rows = filterWonDeals(won?.items ?? [], { ...recorte, onlySplit: false }).rows;
      }
      if (params.get("ordem") === "valor") rows = [...rows].sort((a, b) => b.value - a.value);
      sheets.push({
        name: `Negócios de ${selected.name}`,
        headers: ["Fechado em", "Cliente", "Negócio", "Funil", "Tipo de crédito", "Valor líquido (parte)", "Valor bruto (parte)", "Parte", "Valor total da venda", "Dividido com"],
        rows: rows.map((d) => [
          day(d.closedAt),
          d.contactName,
          d.name,
          d.pipelineName,
          d.creditType ?? "",
          money(d.value),
          money(d.grossValue),
          d.split ? `${d.split.percent}%` : "100%",
          money(d.split?.totalValue ?? d.value),
          d.split?.others.map((o) => `${o.name} ${o.percent}%`).join(" / ") ?? "",
        ]),
      });
    }

    return xlsxResponse({
      filename: "negocios-ganhos",
      title: "Negócios ganhos",
      filters: [
        ["Período", periodLabel(period, brazilDateKey().slice(0, 7))],
        ["Funil", pipeline?.name ?? "Todos os funis"],
        ["Equipe", team || "Todas"],
        ["Situação", status === "ativos" ? "Só ativos" : status === "inativos" ? "Só inativos" : "Ativos e inativos"],
        ["Busca de consultor", search || "—"],
        ["Negócios de", selected?.name ?? "—"],
        ["Busca de cliente ou negócio", query || "—"],
        ["Só divididos", onlySplit ? "Sim" : "Não"],
      ],
      sheets,
    });
  });
}
