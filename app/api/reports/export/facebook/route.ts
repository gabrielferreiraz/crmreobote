import { NextResponse } from "next/server";
import { requireRole } from "@/lib/require-role";
import { runWithTenant } from "@/lib/tenant-context";
import { getAdSpendSummary } from "@/lib/meta-ads/insights";
import { getCampaignPerformance } from "@/lib/meta-ads/performance";
import { aggregatePerformance } from "@/lib/meta-ads/aggregate";
import { guardReportExport } from "@/lib/reports/export-guard";
import { int, money, percent, xlsxResponse, dayKeyLabel } from "@/lib/reports/xlsx";
import { buildQuickRanges, normalizeDateKeyRange } from "@/lib/date-ranges";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Funil de leads do Facebook Ads em Excel (ver meta-ads-view.tsx). Só Dono, como a tela. */
export async function GET(req: Request) {
  const access = await requireRole(["OWNER"]);
  if (!access.ok) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });
  const { organizationId, userId } = access;
  const limited = await guardReportExport(req, { organizationId, userId, name: access.session?.user?.name ?? "Dono" }, "do Facebook Ads");
  if (limited) return limited;

  const params = new URL(req.url).searchParams;
  const selected = normalizeDateKeyRange(params.get("from") ?? undefined, params.get("to") ?? undefined);
  const thisMonth = buildQuickRanges().find((q) => q.key === "this-month")!.range();
  const period =
    params.get("range") === "all" ? null : { since: selected?.from ?? thisMonth.from, until: selected?.to ?? thisMonth.to };
  const [spend, performance] = await runWithTenant(organizationId, () =>
    Promise.all([getAdSpendSummary(organizationId), getCampaignPerformance(organizationId, period)]),
  );

  const rows = performance.ok ? performance.rows : [];
  const agg = aggregatePerformance(rows);
  const ratio = (v: number | null) => percent(v === null ? null : Math.round(v * 100));

  return xlsxResponse({
    filename: "relatorio-facebook",
    title: "Funil de Leads do Facebook Ads",
    filters: [["Período (data em que o lead chegou)", period ? `${dayKeyLabel(period.since)} a ${dayKeyLabel(period.until)}` : "Todo o histórico"]],
    sheets: [
      {
        name: "Resumo",
        headers: ["Indicador", "Valor"],
        rows: [
          ["Leads", int(agg.leads)],
          ["Qualificados", int(agg.qualifiedLeads)],
          ["Desqualificados", int(agg.unqualifiedLeads)],
          ["Não responderam", int(agg.noResponseLeads)],
          ["Videochamada/Visita", int(agg.meetingLeads)],
          ["No-show", int(agg.noShowLeads)],
          ["Vendas", int(agg.won)],
          ["Valor ganho", money(agg.wonValue)],
          ["Gasto", money(agg.spend)],
          ["Custo por lead", money(agg.costPerLead)],
          ["Custo por videochamada", money(agg.costPerMeeting)],
          ["Custo por venda", money(agg.costPerWon)],
          ["ROI", ratio(agg.roi)],
        ],
      },
      {
        name: "Campanhas",
        headers: ["Campanha", "Tipo", "Gasto", "Leads", "Custo por lead", "Qualificados", "Desqualificados", "Não responderam", "Videochamada/Visita", "No-show", "Vendas", "Perdidos", "Valor ganho", "Ticket médio", "Custo por venda", "ROI"],
        rows: rows.map((r) => [
          r.campaignName, r.isManual ? "Manual" : "Meta", money(r.spend), int(r.leads), money(r.costPerLead),
          int(r.qualifiedLeads), int(r.unqualifiedLeads), int(r.noResponseLeads), int(r.meetingLeads), int(r.noShowLeads),
          int(r.won), int(r.lost), money(r.wonValue), money(r.avgWonValue), money(r.costPerWon), ratio(r.roi),
        ]),
      },
      {
        name: "Anúncios",
        headers: ["Campanha", "Anúncio", "Gasto", "Leads"],
        rows: rows.flatMap((r) => r.ads.map((ad) => [r.campaignName, ad.name, money(ad.spend), int(ad.leads)])),
      },
      ...(spend.ok
        ? [
            {
              name: "Gasto da conta",
              headers: ["Período fixo", "Gasto", "Leads", "Custo por lead"],
              rows: spend.periods.map((p) => [p.label, money(p.spend), int(p.leads), money(p.costPerLead)]),
            },
          ]
        : []),
    ],
  });
}
