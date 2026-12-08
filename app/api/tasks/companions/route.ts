import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/require-role";
import { runWithTenant } from "@/lib/tenant-context";
import { listEligibleCompanions } from "@/lib/task-companions";
import { getDealScope } from "@/lib/team-scope";

export const dynamic = "force-dynamic";

/**
 * Quem pode acompanhar as próprias Visitas/Videochamadas (ver
 * lib/task-companions.ts) — supervisor da equipe + colegas da mesma equipe.
 * Usado pelo seletor "Levar alguém junto" (NewTaskDialog/EditTaskDialog/o
 * formulário de atividade do Negócio).
 *
 * `?ownerId=` é pra quando quem está marcando a atividade NÃO é o dono dela
 * (ex.: Dono/Gerente/Supervisor registrando uma Visita no negócio de outro
 * consultor — ver deal-detail.tsx) — sem isso a lista viria da PRÓPRIA
 * equipe de quem está logado, não da equipe de quem vai ficar responsável
 * pela tarefa, e o POST/PUT (que valida certo, pela equipe do dono de
 * verdade) recusaria o acompanhante escolhido. Só aceito se `ownerId` está
 * no escopo de quem pediu (mesma regra de scopeWhere/taskScopeWhere).
 */
export async function GET(req: NextRequest) {
  const access = await requireRole(["OWNER", "MANAGER", "SUPERVISOR", "MEMBER"]);
  if (!access.ok) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  const requestedOwnerId = req.nextUrl.searchParams.get("ownerId");

  return runWithTenant(access.organizationId, async () => {
    let ownerId = access.userId;
    if (requestedOwnerId && requestedOwnerId !== access.userId) {
      const scope = await getDealScope(access.organizationId, access.userId, access.role);
      const allowed = scope.type === "all" || scope.ownerIds.includes(requestedOwnerId);
      if (!allowed) return NextResponse.json({ error: "Sem acesso a este consultor" }, { status: 403 });
      ownerId = requestedOwnerId;
    }
    const companions = await listEligibleCompanions(access.organizationId, ownerId);
    return NextResponse.json(companions);
  });
}
