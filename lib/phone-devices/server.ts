import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/app/generated/prisma/client";
import { effectiveStatus, type DeviceRow, type MemberOption } from "./types";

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
    holderKind: d.holderKind,
    holderMemberId: d.holderMemberId,
    holderName: d.holderName,
    holder: d.holder ? { id: d.holder.id, name: d.holder.user.name, email: d.holder.user.email, area: d.holder.area, active: d.holder.active } : null,
    deliveredAt: d.deliveredAt ? d.deliveredAt.toISOString().slice(0, 10) : null,
    accessories: d.accessories,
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

/** Aparelhos cujo titular (OrganizationUser) está inativo (active = false). Chamar dentro de runWithTenant. */
export async function listInactiveHolderDevices(organizationId: string): Promise<DeviceRow[]> {
  const rows = await prisma.phoneDevice.findMany({
    where: { organizationId, holder: { active: false } },
    orderBy: [{ holder: { user: { name: "asc" } } }, { type: "asc" }],
    include,
  });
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

/** Total e stock não contam perdidos; available + maintenance = stock. */
export type GroupStats = { total: number; inUse: number; stock: number; available: number; maintenance: number };

export type DeviceStats = {
  phones: GroupStats;
  tablets: GroupStats;
  /** Aparelhos em uso sobre o total, em % (perdidos não entram no total). null se não há aparelho. */
  usageRate: number | null;
  /** Disponíveis ou em manutenção. */
  idle: number;
  lost: number;
};

/** Números da "Visão geral dos aparelhos". Chamar dentro de runWithTenant. */
export async function getDeviceStats(organizationId: string): Promise<DeviceStats> {
  const rows = await prisma.phoneDevice.findMany({ where: { organizationId }, select: { type: true, status: true, holderMemberId: true, holderName: true } });
  const phones: GroupStats = { total: 0, inUse: 0, stock: 0, available: 0, maintenance: 0 };
  const tablets: GroupStats = { total: 0, inUse: 0, stock: 0, available: 0, maintenance: 0 };
  let idle = 0;
  let lost = 0;
  for (const r of rows) {
    const st = effectiveStatus(r);
    if (st === "PERDIDO") { lost++; continue; }
    const g = r.type === "TABLET" ? tablets : phones;
    g.total++;
    if (st === "EM_USO") g.inUse++;
    else {
      g.stock++;
      idle++;
      if (st === "MANUTENCAO") g.maintenance++;
      else g.available++;
    }
  }
  const total = phones.total + tablets.total;
  return { phones, tablets, usageRate: total ? Math.round(((phones.inUse + tablets.inUse) / total) * 100) : null, idle, lost };
}

export { include as deviceInclude };
