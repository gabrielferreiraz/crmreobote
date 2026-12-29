import { NextResponse } from "next/server";
import { getCurrentMembership } from "@/lib/current-membership";
import { prisma } from "@/lib/prisma";
import { runWithTenant } from "@/lib/tenant-context";

// Registra o aceite do PRÓPRIO usuário logado. Não lê corpo nem id do frontend:
// ninguém consegue aceitar em nome de outra pessoa.
export async function POST() {
  const m = await getCurrentMembership();
  if (!m?.active) return NextResponse.json({ error: "Não autorizado" }, { status: 401 });

  // Só grava na primeira vez (a data do aceite original não é sobrescrita).
  // Hora do servidor, não do navegador.
  await runWithTenant(m.organizationId, () =>
    prisma.user.updateMany({
      where: { id: m.userId, acceptedTerm: false },
      data: { acceptedTerm: true, acceptedTermAt: new Date() },
    }),
  );
  return NextResponse.json({ ok: true });
}
