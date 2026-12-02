import { NextResponse } from "next/server";
import { getMyCoupons } from "@/lib/coupons";

export const dynamic = "force-dynamic";

/** Cupons do usuário logado. Não aceita id: só devolve os da própria sessão. */
export async function GET() {
  const mine = await getMyCoupons();
  if (!mine) return NextResponse.json({ error: "Não autenticado" }, { status: 401 });
  return NextResponse.json(mine);
}
