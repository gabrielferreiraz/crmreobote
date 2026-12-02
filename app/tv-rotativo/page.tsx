import { redirect } from "next/navigation";
import { requireRole } from "@/lib/require-role";
import { getTvMetrics, getTvRanking } from "@/lib/tv-dashboard";
import { TvShell } from "@/components/tv-shell";
import { TvRotativoView } from "./tv-rotativo-view";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "TV rotativa",
};

/**
 * TV que alterna o pódio e o Ranking do mês completo (ver tv-rotativo-view.tsx).
 * Exige login e só Dono/Gerente entram: ela mostra a lista de TODOS que
 * venderam, que a TV principal (/tv, que cliente pode ver) deixa de fora de
 * propósito. Quem não pode volta pra /tv, o painel normal.
 */
export default async function TvRotativoPage() {
  const access = await requireRole(["OWNER", "MANAGER"]);
  if (!access.ok || !access.organizationId) redirect("/tv");

  const [metrics, ranking] = await Promise.all([
    getTvMetrics(access.organizationId),
    getTvRanking(access.organizationId),
  ]);

  return (
    <TvShell>
      <TvRotativoView initialMetrics={metrics} initialRanking={ranking} />
    </TvShell>
  );
}
