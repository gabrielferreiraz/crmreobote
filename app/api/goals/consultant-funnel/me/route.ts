import { NextResponse } from "next/server";
import { requireRole } from "@/lib/require-role";
import { runWithTenant } from "@/lib/tenant-context";
import { getOwnConsultantFunnel } from "@/lib/goals/consultant-funnel";

export const dynamic = "force-dynamic";

/** Funil de Expectativa do PRÓPRIO consultor — qualquer papel pode ver o próprio (Supervisor/Gerente/Dono também, se algum dia tiverem meta própria). */
export async function GET() {
  const access = await requireRole(["OWNER", "MANAGER", "SUPERVISOR", "MEMBER"]);
  if (!access.ok) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });

  return runWithTenant(access.organizationId, async () => {
    const funnel = await getOwnConsultantFunnel(access.organizationId, access.userId);
    return NextResponse.json(funnel);
  });
}
