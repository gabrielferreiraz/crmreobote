import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { runWithTenant } from "@/lib/tenant-context";
import { requirePhoneDeviceAccess } from "@/lib/phone-devices/access";
import { parseDeviceBody } from "@/lib/phone-devices/parse";
import { deviceInclude, listDevices, listMemberOptions, toRow } from "@/lib/phone-devices/server";
import { Prisma } from "@/app/generated/prisma/client";

export const dynamic = "force-dynamic";

export async function GET() {
  const access = await requirePhoneDeviceAccess();
  if (!access.ok) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });
  return runWithTenant(access.organizationId, async () => {
    const [devices, members] = await Promise.all([listDevices(access.organizationId), listMemberOptions(access.organizationId)]);
    return NextResponse.json({ devices, members });
  });
}

export async function POST(req: Request) {
  const access = await requirePhoneDeviceAccess();
  if (!access.ok) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });

  const parsed = parseDeviceBody(await req.json().catch(() => null), false);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const data = parsed.data as Prisma.PhoneDeviceUncheckedCreateInput;

  return runWithTenant(access.organizationId, async () => {
    if (data.holderMemberId) {
      const holder = await prisma.organizationUser.findFirst({ where: { id: data.holderMemberId, organizationId: access.organizationId }, select: { id: true } });
      if (!holder) return NextResponse.json({ error: "Responsável não encontrado" }, { status: 400 });
    }
    try {
      const created = await prisma.phoneDevice.create({
        data: { ...data, organizationId: access.organizationId, rhMemberId: null },
        include: deviceInclude,
      });
      return NextResponse.json({ device: toRow(created) }, { status: 201 });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        return NextResponse.json({ error: "Já existe um aparelho com esse IMEI" }, { status: 409 });
      }
      throw e;
    }
  });
}
