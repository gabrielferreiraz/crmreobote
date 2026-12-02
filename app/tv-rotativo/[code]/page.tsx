import { headers } from "next/headers";
import { requireTvLink } from "@/lib/require-tv-link";
import { getTvMetrics, getTvRanking } from "@/lib/tv-dashboard";
import { TvShell } from "@/components/tv-shell";
import { TvView } from "../../tv/tv-view";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "TV rotativa",
};

/**
 * Versão pública (sem login) da TV rotativa — pro aparelho da parede, que não
 * mantém sessão: é a TV principal, só que o painel da direita alterna (2 min / 3 min)
 * entre o painel com o pódio e o Ranking do mês completo (ver TvView, prop fullRanking). A credencial é o
 * código do tipo RANKING (Configurações → TV), o mesmo de /r/CÓDIGO: como esta
 * tela mostra a lista de todos que venderam, só quem já tem acesso ao ranking
 * completo a abre. O código do painel que cliente enxerga (/t/CÓDIGO) não serve.
 */
export default async function TvRotativoPublicPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const { ok, organizationId } = await requireTvLink(code, ip, "RANKING");

  if (!ok || !organizationId) {
    return (
      <TvShell>
        <div className="flex h-full w-full items-center justify-center text-center">
          <div>
            <p className="text-lg font-semibold text-neutral-200">Código inválido ou revogado</p>
            <p className="mt-1 text-sm text-neutral-500">
              Use o código do Ranking em Configurações → TV, dentro do CRM.
            </p>
          </div>
        </div>
      </TvShell>
    );
  }

  const [metrics, ranking] = await Promise.all([getTvMetrics(organizationId), getTvRanking(organizationId)]);

  return (
    <TvShell>
      <TvView initialMetrics={metrics} rankingCode={code} fullRanking={ranking} />
    </TvShell>
  );
}
