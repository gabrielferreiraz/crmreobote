import { headers } from "next/headers";
import { requireTvLink } from "@/lib/require-tv-link";
import { getTvConfig, getTvMetrics, getTvRanking } from "@/lib/tv-dashboard";
import { TvShell } from "@/components/tv-shell";
import { TvView } from "../../tv/tv-view";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "TV Dashboard",
};

/**
 * Versão pública (sem login) da TV — pro dispositivo que fica pendurado na
 * parede, que não mantém sessão nenhuma (ver app/tv/page.tsx, que exige
 * requireSession; esta aqui é a irmã pública dela, mesma tela, autenticação
 * diferente). Rota no nível RAIZ do site (`/t/CÓDIGO`, não `/tv/p/CÓDIGO`
 * nem `/tv/publico/CÓDIGO`) — pedido explícito de deixar o link inteiro (não
 * só o código) o mais curto possível de digitar num controle remoto; cada
 * segmento de caminho é mais alguns cliques de seta + OK numa tela na
 * parede. Fica fora de app/tv/* de propósito, então não herda
 * app/tv/layout.tsx — usa TvShell (components/tv-shell.tsx) direto, a MESMA
 * moldura visual, só chamada explicitamente aqui.
 *
 * Mostra o painel normal, e OPCIONALMENTE alterna com o Ranking do mês
 * completo — TvDashboardConfig.showMonthlyRankingOnTv (Configurações → TV),
 * ligado por padrão. Pedido explícito, 12/2026: "o pódio de 3 pessoas e o
 * ranking do mês são coisas separadas... tudo opcional", depois de revogar
 * o pedido anterior da diretoria de manter o ranking só numa TV interna.
 * Qualquer código válido, DASHBOARD ou RANKING (ver TvDisplayLinkKind no
 * schema), abre a MESMA coisa aqui — os dois tipos continuam existindo só
 * pra dar um código independente a cada TV/aparelho (cada um revogável sem
 * derrubar o outro), não pra distinguir conteúdo.
 *
 * organizationId nunca vem de parâmetro nenhum além do próprio código —
 * requireTvLink resolve ele no banco (hash do código → organização), mesmo
 * cuidado de segurança do resto do app (ver comentário em app/tv/actions.ts).
 * Código errado/revogado cai numa tela de erro simples, dentro da MESMA
 * moldura escura — nunca um redirect pra /login, que não faz sentido nenhum
 * aqui (não tem conta pra logar).
 */
export default async function TvPublicPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const { ok, organizationId } = await requireTvLink(code, ip);

  if (!ok || !organizationId) {
    return (
      <TvShell>
        <div className="flex h-full w-full items-center justify-center text-center">
          <div>
            <p className="text-lg font-semibold text-neutral-200">Código inválido ou revogado</p>
            <p className="mt-1 text-sm text-neutral-500">
              Gere um novo código em Configurações → TV, dentro do CRM.
            </p>
          </div>
        </div>
      </TvShell>
    );
  }

  const [metrics, config] = await Promise.all([getTvMetrics(organizationId), getTvConfig(organizationId)]);
  // Só busca o ranking quando o interruptor está ligado — sem isso, TvView
  // recebe fullRanking=undefined e nunca entra no rodízio (ver `rotating`
  // em tv-view.tsx), ficando só no painel normal.
  const ranking = config.showMonthlyRankingOnTv ? await getTvRanking(organizationId) : undefined;

  return (
    <TvShell>
      <TvView initialMetrics={metrics} rankingCode={code} fullRanking={ranking} />
    </TvShell>
  );
}
