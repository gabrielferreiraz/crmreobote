import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { requireProcessAccess } from "@/lib/processes/access";
import { runWithTenant } from "@/lib/tenant-context";
import { getAdminReportData } from "@/lib/reports/admin-data";
import { guardReportExport } from "@/lib/reports/export-guard";
import { day, int, money, xlsxResponse, dayKeyLabel } from "@/lib/reports/xlsx";
import { normalizeReportPeople } from "@/lib/reports/people-filter";
import { normalizeDateKeyRange } from "@/lib/date-ranges";
import { daysSince, formatDuration } from "@/lib/format";
import { DOCUMENT_STATUS_LABELS } from "@/app/(dashboard)/processos/document-status";

export const dynamic = "force-dynamic";

/** Relatório do Administrativo em Excel — mesmo alcance e filtros da tela (ver admin-reports-view.tsx). */
export async function GET(req: Request) {
  const access = await requireProcessAccess();
  const session = await auth();
  if (!access.ok || !session) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });
  const limited = await guardReportExport(
    req,
    { organizationId: access.organizationId, userId: session.user.id, name: session.user.name ?? "—" },
    "de processos",
  );
  if (limited) return limited;

  const params = new URL(req.url).searchParams;
  const range = normalizeDateKeyRange(params.get("from") ?? undefined, params.get("to") ?? undefined);
  const who = normalizeReportPeople(params.getAll("who"))[0];
  const pipelineId = params.get("processPipelineId") ?? undefined;
  const data = await runWithTenant(access.organizationId, () =>
    getAdminReportData(access, { from: range?.from, to: range?.to, who, pipelineId }),
  );

  const owner = who?.startsWith("owner:") ? data.ownerOptions.find((o) => o.id === who.slice(6))?.name : null;
  const pipeline = data.filterCategories
    .flatMap((c) => c.pipelines.map((p) => ({ id: p.id, name: `${c.name} · ${p.name}` })))
    .find((p) => p.id === pipelineId);
  const duration = (ms: number | null) => (ms === null ? "" : formatDuration(ms));

  return xlsxResponse({
    filename: "relatorio-processos",
    title: "Relatório do Administrativo",
    filters: [
      ["Responsável", owner ?? "Todos que você enxerga"],
      ["Categoria", pipeline?.name ?? "Todas"],
      ["Período do gráfico", range ? `${dayKeyLabel(range.from)} a ${dayKeyLabel(range.to)}` : "Últimos 6 meses"],
      ["Observação", "Como na tela, o período vale só para a aba Por mês; o resto é a situação atual."],
    ],
    sheets: [
      {
        name: "Resumo",
        headers: ["Indicador", "Valor"],
        rows: [
          ["Total de processos", int(data.processes.length)],
          ["Com documentação pendente", int(data.documentPendingCount)],
          ["Parados", int(data.staleProcesses.length)],
          ["Com mensagem não lida", int(data.unreadContactIds.size)],
          ["Solicitações pendentes", int(data.pendingRequestsCount)],
          ["Valor total em processo", money(data.totalValue)],
          ["Ticket médio por processo", money(data.avgProcessValue)],
          ["Tempo até finalização (média)", duration(data.finalizationStats.avgMs)],
          ["Tempo até finalização (mediana)", duration(data.finalizationStats.medianMs)],
          ["Resposta a solicitações (média)", duration(data.requestStats.avgMs)],
          ["Resposta a solicitações (mediana)", duration(data.requestStats.medianMs)],
        ],
      },
      {
        name: "Processos",
        headers: ["Cliente", "Categoria", "Subcategoria", "Etapa", "Valor", "Responsável", "Cota", "Documentação", "Criado em", "Na etapa desde", "Dias na etapa"],
        rows: data.processes.map((p) => [
          p.contact?.name ?? p.clientName ?? "Sem nome",
          p.pipeline.category.name,
          p.pipeline.name,
          p.stage.name,
          money(Number(p.deal?.value ?? p.value ?? 0)),
          p.owner.name,
          p.quotaNumber ?? "",
          DOCUMENT_STATUS_LABELS[p.documentStatus],
          day(p.createdAt),
          day(p.stageEnteredAt),
          int(daysSince(p.stageEnteredAt)),
        ]),
      },
      {
        name: "Por etapa",
        headers: ["Etapa", "Processos", "Valor"],
        rows: [...data.stageCounts.values()].map((s) => [s.name, int(s.count), money(s.valueSum)]),
      },
      {
        name: "Tempos",
        headers: ["Etapa ou subcategoria", "Tipo", "Tempo médio", "Mediana"],
        rows: [
          ...data.stageTimeBreakdown.map((s) => [s.name, "Na etapa", duration(s.avgMs), ""]),
          ...data.timeByPipeline.map((r) => [r.name, "Até finalização", duration(r.finalization.avgMs), duration(r.finalization.medianMs)]),
        ],
      },
      {
        name: "Por categoria",
        headers: ["Categoria", "Processos", "Valor"],
        rows: data.categoryBreakdown.map((c) => [c.name, int(c.count), money(c.value)]),
      },
      {
        name: "Por mês",
        headers: ["Mês", "Processos adicionados"],
        rows: data.processesByMonth.map((b) => [b.tooltipLabel, int(b.value)]),
      },
    ],
  });
}
