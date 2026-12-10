import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/app/generated/prisma/client";
import type { DeviceRow, MemberOption } from "./types";

const include = {
  holder: { select: { id: true, area: true, active: true, user: { select: { name: true, email: true } } } },
} satisfies Prisma.PhoneDeviceInclude;

type DeviceWithHolder = Prisma.PhoneDeviceGetPayload<{ include: typeof include }>;

export function toRow(d: DeviceWithHolder): DeviceRow {
  return {
    id: d.id,
    type: d.type,
    model: d.model,
    brand: d.brand,
    serial: d.serial,
    imei1: d.imei1,
    imei2: d.imei2,
    storage: d.storage,
    line1: d.line1,
    line2: d.line2,
    status: d.status,
    condition: d.condition,
    inventoryCheck: d.inventoryCheck,
    holderMemberId: d.holderMemberId,
    holderName: d.holderName,
    holder: d.holder ? { id: d.holder.id, name: d.holder.user.name, email: d.holder.user.email, area: d.holder.area, active: d.holder.active } : null,
    deliveredAt: d.deliveredAt ? d.deliveredAt.toISOString().slice(0, 10) : null,
    accessories: d.accessories,
    installmentCount: d.installmentCount,
    installmentValue: d.installmentValue ? Number(d.installmentValue) : null,
    installmentsPaid: d.installmentsPaid,
    deductFromCommission: d.deductFromCommission,
    paymentNotes: d.paymentNotes,
    context: d.context,
    notes: d.notes,
  };
}

/** Chamar dentro de runWithTenant. */
export async function listDevices(organizationId: string): Promise<DeviceRow[]> {
  const rows = await prisma.phoneDevice.findMany({ where: { organizationId }, orderBy: [{ type: "asc" }, { createdAt: "desc" }], include });
  return rows.map(toRow);
}

export async function getDevice(organizationId: string, id: string): Promise<DeviceRow | null> {
  const d = await prisma.phoneDevice.findFirst({ where: { id, organizationId }, include });
  return d ? toRow(d) : null;
}

/** Membros que podem receber um aparelho (nome/e-mail vêm do User, nunca copiados). */
export async function listMemberOptions(organizationId: string): Promise<MemberOption[]> {
  const members = await prisma.organizationUser.findMany({
    where: { organizationId },
    orderBy: [{ active: "desc" }, { user: { name: "asc" } }],
    select: { id: true, area: true, active: true, user: { select: { name: true, email: true } } },
  });
  return members.map((m) => ({ id: m.id, name: m.user.name, email: m.user.email, area: m.area, active: m.active }));
}

export { include as deviceInclude };
