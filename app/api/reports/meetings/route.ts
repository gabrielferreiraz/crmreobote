import { NextResponse } from "next/server";
import { requireRole } from "@/lib/require-role";
import { runWithTenant } from "@/lib/tenant-context";
import { getDealScope } from "@/lib/team-scope";
import type { DealScope } from "@/lib/team-scope";
import { getCurrentMembership } from "@/lib/current-membership";
import { seesOrganizationWideCommercialReport } from "@/lib/reports/scope";
import { fetchMeetings, isMeetingListKind } from "@/lib/reports/meetings-list";

export const dynamic = "force-dynamic";

function parseDate(value: string | null): Date | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Encontros (videochamada/visita) de uma pessoa — abre pelos números do card
 * "Videochamadas e visitas" do ranking. `from`/`to` chegam JÁ resolvidos pelo
 * relatório (mesma ideia de /api/reports/won-deals). Escopo por papel igual ao
 * dos ganhos: fora dele responde 404, nunca uma lista vazia.
 */
export async function GET(req: Request) {
  const access = await requireRole(["OWNER", "MANAGER", "SUPERVISOR", "MEMBER"]);
  if (!access.ok) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });

  const { searchParams } = new URL(req.url);
  const ownerId = searchParams.get("ownerId");
  if (!ownerId) return NextResponse.json({ error: "ownerId é obrigatório" }, { status: 400 });
  const kind = searchParams.get("kind");
  if (!isMeetingListKind(kind)) return NextResponse.json({ error: "kind inválido" }, { status: 400 });

  return runWithTenant(access.organizationId, async () => {
    const membership = await getCurrentMembership();
    const scope: DealScope = seesOrganizationWideCommercialReport(membership?.area)
      ? { type: "all" }
      : await getDealScope(access.organizationId, access.userId, access.role);
    const result = await fetchMeetings({
      organizationId: access.organizationId,
      scope,
      ownerId,
      kind,
      from: parseDate(searchParams.get("from")),
      to: parseDate(searchParams.get("to")),
    });
    if (!result) return NextResponse.json({ error: "Pessoa não encontrada" }, { status: 404 });
    return NextResponse.json(result);
  });
}
