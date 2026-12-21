import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { runWithTenant } from "@/lib/tenant-context";
import { getCurrentMembership } from "@/lib/current-membership";
import { getDealScope, type DealScope } from "@/lib/team-scope";
import { brazilDateKey } from "@/lib/timezone";
import { seesOrganizationWideCommercialReport } from "@/lib/reports/scope";
import { ALL_WINS_LIMIT, fetchWonDeals } from "@/lib/reports/won-deals";
import { getWinsOverview } from "@/lib/reports/wins-overview";
import { normalizePeriod, rankPeople } from "@/lib/reports/wins-view";
import { WinsBrowser } from "./wins-browser";

export const dynamic = "force-dynamic";

/**
 * Negócios GANHOS por consultor: a lista de pessoas de um lado, os ganhos da
 * escolhida do outro. Os totais de todo mundo e o histórico da pessoa vêm de
 * uma vez, e o navegador troca de consultor, mês e funil sem recarregar.
 */
export default async function GanhosPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const one = (key: string) => (typeof sp[key] === "string" ? (sp[key] as string) : "");

  const session = await auth();
  const organizationId = session!.user.organizationId!;
  const userId = session!.user.id;

  return runWithTenant(organizationId, async () => {
    const membership = await getCurrentMembership();
    // Mesmo alcance do relatório: Administrativo vê todos; os demais, o escopo do papel.
    const scope: DealScope = seesOrganizationWideCommercialReport(membership?.area)
      ? { type: "all" }
      : await getDealScope(organizationId, userId, session!.user.role);

    const [people, pipelines] = await Promise.all([
      getWinsOverview(organizationId, scope),
      prisma.pipeline.findMany({ where: { organizationId }, orderBy: { order: "asc" }, select: { id: true, name: true } }),
    ]);

    // Sem consultor na URL (ou fora do alcance de quem abriu): o primeiro do ranking.
    const ranked = rankPeople(people.filter((p) => p.active), normalizePeriod(one("periodo")), "");
    const initialId = people.find((p) => p.id === one("consultor"))?.id ?? ranked[0]?.person.id ?? people[0]?.id ?? null;
    const initial = initialId
      ? await fetchWonDeals({ organizationId, scope, ownerId: initialId, take: ALL_WINS_LIMIT })
      : null;

    return (
      <WinsBrowser
        people={people}
        pipelines={pipelines}
        currentMonth={brazilDateKey().slice(0, 7)}
        initialId={initialId}
        initialItems={initial?.items ?? []}
      />
    );
  });
}
