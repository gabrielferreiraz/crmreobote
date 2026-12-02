"use server";

import { headers } from "next/headers";
import { getTvMetrics, getTvRanking } from "@/lib/tv-dashboard";
import { requireSession } from "@/lib/require-session";
import { requireTvLink } from "@/lib/require-tv-link";
import { requireRole } from "@/lib/require-role";

/**
 * Antes recebia `organizationId` direto do cliente (ver tv-view.tsx, que
 * chama isso a cada 30s pra atualizar a TV sozinha) e confiava nele sem
 * checar nada — qualquer um com sessão (ou nem isso, Server Actions são
 * alcançáveis por qualquer requisição que conheça a rota) podia chamar essa
 * action com o id de OUTRA organização e receber ranking de vendedor,
 * valores fechados e nome de quem vendeu de um concorrente. Hoje isso não
 * vazava nada porque as consultas de dentro de getTvMetrics ainda não
 * tinham `runWithTenant` (RLS bloqueava tudo em silêncio — ver
 * lib/tv-dashboard.ts) — só que corrigir aquilo SEM corrigir isto aqui
 * teria destravado o vazamento de verdade. organizationId agora vem só da
 * sessão de quem está logado nesta aba/TV, nunca de um parâmetro do
 * chamador.
 *
 * `publicCode` (opcional): quem chama a partir do link público (ver
 * app/t/[code]/page.tsx, tv-view.tsx#publicCode) não tem sessão nenhuma —
 * o dispositivo de TV não faz login. Nesse caso resolve organizationId pelo
 * código (requireTvLink, com rate limit por IP) em vez da sessão. Continua
 * sendo o SERVIDOR quem decide qual organização, nunca um id que o cliente
 * mande — mesmo cuidado do parágrafo acima, só que pra uma 2ª origem
 * possível de chamada.
 */
export async function fetchTvMetrics(publicCode?: string) {
  if (publicCode) {
    const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
    const { ok, organizationId } = await requireTvLink(publicCode, ip);
    if (!ok || !organizationId) throw new Error("Código inválido ou revogado");
    return await getTvMetrics(organizationId);
  }

  const { organizationId } = await requireSession();
  if (!organizationId) throw new Error("Não autenticado");
  return await getTvMetrics(organizationId);
}

/**
 * Busca do Ranking do mês pra tela app/r/[code] (ver app/tv/ranking-view.tsx).
 * SEM login, de propósito (pedido explícito: a TV do ranking nunca faz login) —
 * a única credencial é o código do link, validado aqui como tipo RANKING: um
 * código da TV principal (DASHBOARD) NÃO serve pra buscar o ranking, e
 * vice-versa (ver requireTvLink em lib/require-tv-link.ts). É essa checagem,
 * feita no servidor, que mantém o ranking fora do alcance de quem só tem
 * acesso à TV que cliente enxerga — esconder na tela não bastaria, uma Server
 * Action é chamável por qualquer requisição.
 *
 * Por isso `publicCode` é OBRIGATÓRIO e não existe caminho por sessão logada
 * (como fetchTvMetrics tem): uma sessão qualquer, inclusive a de um aparelho
 * logado na TV principal, não consegue buscar o ranking.
 */
export async function fetchTvRanking(publicCode: string) {
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const { ok, organizationId } = await requireTvLink(publicCode, ip, "RANKING");
  if (!ok || !organizationId) throw new Error("Código inválido ou revogado");
  return await getTvRanking(organizationId);
}

/**
 * Ranking do mês pra TV ROTATIVA (app/tv-rotativo), aberta por quem está
 * LOGADO no CRM — alterna o pódio com a lista completa. Diferente de
 * fetchTvRanking (só por código), aqui a credencial é a sessão, e só Dono e
 * Gerente passam: o mesmo nível de quem pode gerar o código do Ranking
 * (ver app/api/tv-display-link/route.ts). Um consultor logado não consegue
 * buscar a lista completa por aqui. O que fica fora de risco: a TV que cliente
 * enxerga (/t/CÓDIGO) segue só com o pódio e não usa esta action.
 */
export async function fetchTvRankingLoggedIn() {
  const access = await requireRole(["OWNER", "MANAGER"]);
  if (!access.ok || !access.organizationId) throw new Error("Sem permissão");
  return await getTvRanking(access.organizationId);
}

/**
 * Métricas do painel (pódio etc.) pra TV rotativa PÚBLICA (app/tv-rotativo/
 * [code]). A credencial é o código do tipo RANKING — o mesmo que já dá acesso à
 * lista completa em /r/CÓDIGO —, então quem chega aqui já podia ver o ranking.
 * O código do painel comum (DASHBOARD, a TV que cliente enxerga) NÃO serve.
 */
export async function fetchTvMetricsByRankingCode(rankingCode: string) {
  const ip = (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const { ok, organizationId } = await requireTvLink(rankingCode, ip, "RANKING");
  if (!ok || !organizationId) throw new Error("Código inválido ou revogado");
  return await getTvMetrics(organizationId);
}
