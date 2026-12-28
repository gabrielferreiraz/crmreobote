import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { getCurrentUserArea } from "@/lib/user-area";
import { runWithTenant } from "@/lib/tenant-context";
import { getDeviceStats } from "@/lib/phone-devices/server";
import { guardReportExport } from "@/lib/reports/export-guard";
import { int, percent, xlsxResponse } from "@/lib/reports/xlsx";

export const dynamic = "force-dynamic";

/** Visão geral dos aparelhos (tela do RH) em Excel. */
export async function GET(req: Request) {
  const session = await auth();
  const area = await getCurrentUserArea();
  const organizationId = session?.user.organizationId;
  if (!session || !organizationId || (area !== "RECURSOS_HUMANOS" && session.user.role !== "OWNER")) {
    return NextResponse.json({ error: "Sem permissão" }, { status: 403 });
  }
  const limited = await guardReportExport(req, { organizationId, userId: session.user.id, name: session.user.name ?? "—" }, "de aparelhos");
  if (limited) return limited;
  const stats = await runWithTenant(organizationId, () => getDeviceStats(organizationId));

  return xlsxResponse({
    filename: "relatorio-aparelhos",
    title: "Visão geral dos aparelhos",
    filters: [["Base", "Cadastro de Celulares e Tablets"]],
    sheets: [
      {
        name: "Aparelhos",
        headers: ["Indicador", "Valor"],
        rows: [
          ["Celulares", int(stats.phones.total)],
          ["Celulares em uso", int(stats.phones.inUse)],
          ["Celulares em estoque", int(stats.phones.stock)],
          ["Tablets", int(stats.tablets.total)],
          ["Tablets em uso", int(stats.tablets.inUse)],
          ["Tablets em estoque", int(stats.tablets.stock)],
          ["Índice de uso", percent(stats.usageRate)],
          ["Ociosos", int(stats.idle)],
          ["Perdidos", int(stats.lost)],
        ],
      },
    ],
  });
}
