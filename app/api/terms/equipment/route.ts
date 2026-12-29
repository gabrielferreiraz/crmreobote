import { NextResponse } from "next/server";
import { getCurrentMembership } from "@/lib/current-membership";

// Estado do aceite do usuário AUTENTICADO (identificado pela sessão, nunca por id enviado).
export async function GET() {
  const m = await getCurrentMembership();
  if (!m?.active) return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  return NextResponse.json({ accepted: m.acceptedTerm }, { headers: { "Cache-Control": "no-store" } });
}
