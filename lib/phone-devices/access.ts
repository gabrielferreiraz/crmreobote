import { getCurrentMembership } from "@/lib/current-membership";

/** Celulares e tablets: só o RH e o Dono. Confere no banco (não confia só no JWT). */
export async function requirePhoneDeviceAccess() {
  const membership = await getCurrentMembership();
  if (!membership?.active) return { ok: false as const };
  if (membership.role !== "OWNER" && membership.area !== "RECURSOS_HUMANOS") return { ok: false as const };
  return {
    ok: true as const,
    organizationId: membership.organizationId,
    userId: membership.userId,
    actorName: membership.name ?? membership.email ?? "?",
  };
}
