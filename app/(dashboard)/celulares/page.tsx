import { redirect } from "next/navigation";
import { getCurrentMembership } from "@/lib/current-membership";
import { runWithTenant } from "@/lib/tenant-context";
import { listDevices, listInactiveHolderDevices, listMemberOptions } from "@/lib/phone-devices/server";
import { listCredentials } from "@/lib/phone-devices/credentials";
import { DevicesView } from "./devices-view";

export default async function CelularesPage() {
  const membership = await getCurrentMembership();
  if (!membership || (membership.role !== "OWNER" && membership.area !== "RECURSOS_HUMANOS")) redirect("/");

  const { devices, members, credentials, inactiveDevices } = await runWithTenant(membership.organizationId, async () => {
    const [devices, members, credentials, inactiveDevices] = await Promise.all([
      listDevices(membership.organizationId),
      listMemberOptions(membership.organizationId),
      listCredentials(membership.organizationId),
      listInactiveHolderDevices(membership.organizationId),
    ]);
    return { devices, members, credentials, inactiveDevices };
  });
  return <DevicesView devices={devices} members={members} credentials={credentials} inactiveDevices={inactiveDevices} />;
}
