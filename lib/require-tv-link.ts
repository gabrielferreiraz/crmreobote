import { prisma } from "@/lib/prisma";
import { hashTvDisplayLinkCode, normalizeTvDisplayLinkCode, RANKING_CODE_LENGTH } from "@/lib/tv-display-link";
import { runWithTvLinkLookup } from "@/lib/tenant-context";
import { rateLimit } from "@/lib/rate-limit";
import { checkShortCodeAttempt, recordShortCodeAttempt, shortCodePairKey } from "@/lib/tv-link-guard";

/**
 * Autenticação do link público (sem login) da TV — app/t/[code]/ (a
 * página em si) e app/tv/actions.ts (o polling que ela dispara a cada 15s)
 * chamam isto em vez de requireSession. Mesmo contrato de retorno
 * (ok/organizationId) que requireSession/requireApiKey, pra quem chama
 * continuar dentro de runWithTenant do jeito de sempre depois.
 *
 * `ip` é obrigatório — o código é curto de propósito (fácil de digitar no
 * controle da TV, ver lib/tv-display-link.ts), então a 2ª camada de defesa
 * contra tentativa de adivinhação é limitar quantas tentativas cada IP pode
 * fazer, não só a entropia do código em si. 60 tentativas/5min é bem folgado
 * pra uso legítimo (uma TV só faz 1 a cada 15s = 20/5min, sobra margem pra
 * F5 manual no meio) e inviabiliza forçar um código de 60 bits de entropia
 * na prática.
 *
 * Qualquer código válido e não revogado de QUALQUER tipo autentica — os dois
 * tipos continuam existindo no banco só pra permitir dois códigos
 * independentes (cada TV com o seu, revogável sem afetar a outra). Mas o
 * `kind` devolvido aqui importa pra quem chama: app/t/[code]/page.tsx usa ele
 * pra decidir QUAL tela mostrar (DASHBOARD = painel + propaganda com opção de
 * alternar pro Ranking do mês; RANKING = tela cheia só do Ranking do mês,
 * sem propaganda — pedido explícito, 12/2026).
 *
 * O código do RANKING tem só 3 caracteres (ver lib/tv-display-link.ts), então
 * passa por uma proteção EXTRA contra adivinhação — orçamento de chutes
 * errados por IP e no total (lib/tv-link-guard.ts) — além do limite geral
 * acima. Decidido pelo COMPRIMENTO do código (não pelo kind, mais simples e
 * já é 1:1 com ele hoje): o de 12 do DASHBOARD segue só com o limite geral.
 */
export async function requireTvLink(rawCode: string, ip: string) {
  const rl = rateLimit(`tv-link:${ip}`, 60, 5 * 60 * 1000);
  if (!rl.allowed) return { ok: false as const, organizationId: null, kind: null };

  const code = normalizeTvDisplayLinkCode(rawCode);
  const codeHash = hashTvDisplayLinkCode(code);

  // Código curto: recusa ANTES de consultar o banco quando o orçamento de
  // chutes errados acabou (recusar só depois de saber que está errado seria
  // um oráculo de adivinhação).
  const guardKey = code.length === RANKING_CODE_LENGTH ? shortCodePairKey(ip, codeHash) : null;
  let trusted = false;
  if (guardKey) {
    const check = checkShortCodeAttempt(ip, guardKey);
    if (!check.allowed) return { ok: false as const, organizationId: null, kind: null };
    trusted = check.trusted;
  }

  const link = await runWithTvLinkLookup(codeHash, () => prisma.tvDisplayLink.findUnique({ where: { tokenHash: codeHash } }));
  const valid = !!link && !link.revokedAt;
  if (guardKey) recordShortCodeAttempt(ip, guardKey, valid, trusted);
  if (!link || !valid) return { ok: false as const, organizationId: null, kind: null };

  // Fire-and-forget — não atrasa a TV por causa de um campo que só serve
  // pra exibir "último uso" na UI de gestão (mesmo padrão de
  // lib/require-api-key.ts).
  runWithTvLinkLookup(codeHash, () =>
    prisma.tvDisplayLink.update({ where: { id: link.id }, data: { lastUsedAt: new Date() } }),
  ).catch(() => {});

  return { ok: true as const, organizationId: link.organizationId, kind: link.kind };
}
