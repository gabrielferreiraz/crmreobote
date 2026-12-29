import { NextResponse } from "next/server";
import { getCurrentMembership } from "@/lib/current-membership";
import { prisma } from "@/lib/prisma";
import { runWithTenant } from "@/lib/tenant-context";

// Quem já assinou o termo — para a tela Usuários (Dono, gerente e RH, mesma regra da página).
export async function GET() {
  const m = await getCurrentMembership();
  if (!m?.active || (!["OWNER", "MANAGER"].includes(m.role) && m.area !== "RECURSOS_HUMANOS")) {
    return NextResponse.json({ error: "Sem permissão" }, { status: 403 });
  }
  const users = await runWithTenant(m.organizationId, () =>
    prisma.user.findMany({
      where: { orgs: { some: { organizationId: m.organizationId } } },
      select: { id: true, acceptedTerm: true, acceptedTermAt: true },
    }),
  );
  return NextResponse.json(
    { users: users.map((u) => ({ userId: u.id, acceptedTerm: u.acceptedTerm, acceptedTermAt: u.acceptedTermAt })) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
