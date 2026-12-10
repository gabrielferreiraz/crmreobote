import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { runWithTenant } from "@/lib/tenant-context";
import { requirePhoneDeviceAccess } from "@/lib/phone-devices/access";
import { parseDeviceBody } from "@/lib/phone-devices/parse";
import { deviceInclude, toRow } from "@/lib/phone-devices/server";
import { Prisma } from "@/app/generated/prisma/client";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requirePhoneDeviceAccess();
  if (!access.ok) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });

  const parsed = parseDeviceBody(await req.json().catch(() => null), true);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const data = parsed.data as Prisma.PhoneDeviceUncheckedUpdateInput;

  return runWithTenant(access.organizationId, async () => {
    const existing = await prisma.phoneDevice.findFirst({ where: { id, organizationId: access.organizationId }, select: { id: true } });
    if (!existing) return NextResponse.json({ error: "Aparelho não encontrado" }, { status: 404 });
    if (typeof data.holderMemberId === "string") {
      const holder = await prisma.organizationUser.findFirst({ where: { id: data.holderMemberId, organizationId: access.organizationId }, select: { id: true } });
      if (!holder) return NextResponse.json({ error: "Responsável não encontrado" }, { status: 400 });
    }
    try {
      const updated = await prisma.phoneDevice.update({ where: { id }, data, include: deviceInclude });
      return NextResponse.json({ device: toRow(updated) });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        return NextResponse.json({ error: "Já existe um aparelho com esse IMEI" }, { status: 409 });
      }
      throw e;
    }
  });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requirePhoneDeviceAccess();
  if (!access.ok) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });

  return runWithTenant(access.organizationId, async () => {
    const result = await prisma.phoneDevice.deleteMany({ where: { id, organizationId: access.organizationId } });
    if (result.count === 0) return NextResponse.json({ error: "Aparelho não encontrado" }, { status: 404 });
    return NextResponse.json({ ok: true });
  });
}
