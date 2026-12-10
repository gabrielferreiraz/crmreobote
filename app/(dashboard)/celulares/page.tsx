import { redirect } from "next/navigation";
import { getCurrentMembership } from "@/lib/current-membership";
import { runWithTenant } from "@/lib/tenant-context";
import { listDevices, listMemberOptions } from "@/lib/phone-devices/server";
import { DevicesView } from "./devices-view";

export default async function CelularesPage() {
  const membership = await getCurrentMembership();
  if (!membership || (membership.role !== "OWNER" && membership.area !== "RECURSOS_HUMANOS")) redirect("/");

  const { devices, members } = await runWithTenant(membership.organizationId, async () => {
    const [devices, members] = await Promise.all([listDevices(membership.organizationId), listMemberOptions(membership.organizationId)]);
    return { devices, members };
  });
  return <DevicesView devices={devices} members={members} />;
}
