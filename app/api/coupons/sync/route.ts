import { NextResponse } from "next/server";
import { requireRole } from "@/lib/require-role";
import { syncOrganizationCoupons } from "@/lib/coupons";

export const dynamic = "force-dynamic";

/** Rotina geral: recalcula os cupons de todos os consultores da organização. Só Dono e Gerente. */
export async function POST() {
  const access = await requireRole(["OWNER", "MANAGER"]);
  if (!access.ok || !access.organizationId) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });
  const result = await syncOrganizationCoupons(access.organizationId);
  return NextResponse.json({ ok: true, ...result });
}
