import { NextResponse } from "next/server";
import { getCouponReport } from "@/lib/coupons";

export const dynamic = "force-dynamic";

/** Lista de cupons de todos os consultores — só Dono e Gerente (conferido de novo em getCouponReport). */
export async function GET() {
  const report = await getCouponReport();
  if (!report) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });
  return NextResponse.json(report);
}
