import { logAudit } from "@/lib/audit-log";
import { getClientIp, rateLimitOrResponse } from "@/lib/rate-limit";

/** Limite por pessoa e registro na auditoria: relatório com nome de cliente está saindo do CRM. */
export async function guardReportExport(
  req: Request,
  who: { organizationId: string; userId: string; name: string },
  report: string,
) {
  const limited = rateLimitOrResponse(`report-export:${who.userId}`, 20, 10 * 60_000);
  if (limited) return limited;
  await logAudit({
    organizationId: who.organizationId,
    actorUserId: who.userId,
    actorName: who.name,
    action: "REPORT_EXPORTED",
    detail: `Exportou o relatório ${report} em Excel.`,
    ip: getClientIp(req),
  });
  return null;
}
