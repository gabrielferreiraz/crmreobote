import { NextResponse } from "next/server";
import { requireRole } from "@/lib/require-role";
import { runWithTenant } from "@/lib/tenant-context";
import { loadDealView } from "@/lib/deals/deal-view";

export const dynamic = "force-dynamic";

/**
 * Visão completa do negócio para o painel lateral do Kanban expandido —
 * exatamente o que a página /negocios/[id] carrega (mesma função, mesmas
 * regras de acesso), só que em JSON para abrir ao lado da lista sem trocar
 * de tela.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  const access = await requireRole(["OWNER", "MANAGER", "SUPERVISOR", "MEMBER"]);
  if (!access.ok) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  return runWithTenant(access.organizationId, async () => {
    const result = await loadDealView(
      { organizationId: access.organizationId, userId: access.userId, role: access.role },
      id,
      { withNeighbors: false },
    );
    return NextResponse.json(result, {
      status: result.kind === "not-found" ? 404 : 200,
      headers: { "Cache-Control": "no-store" },
    });
  });
}
