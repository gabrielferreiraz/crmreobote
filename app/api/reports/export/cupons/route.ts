import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getCouponReport } from "@/lib/coupons";
import { guardReportExport } from "@/lib/reports/export-guard";
import { int, money, xlsxResponse, dayKeyLabel } from "@/lib/reports/xlsx";

export const dynamic = "force-dynamic";

/** Cupons em Excel. A permissão (Dono e Gerente) é a do próprio getCouponReport. */
export async function GET(req: Request) {
  const report = await getCouponReport();
  const session = await auth();
  if (!report || !session?.user.organizationId) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });
  const limited = await guardReportExport(
    req,
    { organizationId: session.user.organizationId, userId: session.user.id, name: session.user.name ?? "—" },
    "de cupons",
  );
  if (limited) return limited;

  const search = (new URL(req.url).searchParams.get("q") ?? "").trim();
  const needle = search.toLocaleLowerCase("pt-BR");
  const rows = report.rows.filter((r) => !needle || r.name.toLocaleLowerCase("pt-BR").includes(needle));

  return xlsxResponse({
    filename: "relatorio-cupons",
    title: "Cupons",
    filters: [
      ["Vendas desde", dayKeyLabel(report.startDate)],
      ["Busca", search || "Todos os consultores"],
    ],
    sheets: [
      {
        name: "Cupons",
        headers: ["Consultor", "Vendas acumuladas", "Cupons"],
        rows: rows.map((r) => [r.name, money(r.volume), int(r.coupons)]),
      },
    ],
  });
}
