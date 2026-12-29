import { prisma } from "@/lib/prisma";
import { runWithTenant } from "@/lib/tenant-context";
import type { TermDevice } from "./equipment-term";

/** Aparelhos que estão com a pessoa (para preencher o termo). */
export async function getTermDevices(organizationId: string, userId: string): Promise<TermDevice[]> {
  return runWithTenant(organizationId, async () => {
    const member = await prisma.organizationUser.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { id: true },
    });
    if (!member) return [];
    const devices = await prisma.phoneDevice.findMany({
      where: { organizationId, holderMemberId: member.id },
      select: { type: true, model: true },
      orderBy: { createdAt: "asc" },
    });
    return devices.map((d) => ({ kind: d.type, model: d.model }));
  });
}
