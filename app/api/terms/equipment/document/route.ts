import { NextResponse } from "next/server";
import { getCurrentMembership } from "@/lib/current-membership";
import { prisma } from "@/lib/prisma";
import { runWithTenant } from "@/lib/tenant-context";
import { getTermDevices } from "@/lib/terms/equipment-term-data";
import { getBrazilParts } from "@/lib/timezone";

const p2 = (n: number) => String(n).padStart(2, "0");

// Termo preenchido de uma pessoa (para o RH abrir/baixar). Mesma regra de acesso da tela Usuários.
export async function GET(req: Request) {
  const m = await getCurrentMembership();
  if (!m?.active || (!["OWNER", "MANAGER"].includes(m.role) && m.area !== "RECURSOS_HUMANOS")) {
    return NextResponse.json({ error: "Sem permissão" }, { status: 403 });
  }
  const userId = new URL(req.url).searchParams.get("userId");
  if (!userId) return NextResponse.json({ error: "Usuário inválido" }, { status: 400 });

  const user = await runWithTenant(m.organizationId, () =>
    prisma.user.findFirst({
      where: { id: userId, orgs: { some: { organizationId: m.organizationId } } },
      select: { name: true, acceptedTermAt: true },
    }),
  );
  if (!user || !user.acceptedTermAt) return NextResponse.json({ error: "Termo ainda não assinado" }, { status: 404 });

  const t = getBrazilParts(user.acceptedTermAt);
  const dateLabel = `${p2(t.day)}/${p2(t.month + 1)}/${t.year}`;
  return NextResponse.json(
    {
      name: user.name,
      dateLabel,
      signedAtLabel: `${dateLabel} às ${p2(t.hour)}:${p2(t.minute)}`,
      devices: await getTermDevices(m.organizationId, userId),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
