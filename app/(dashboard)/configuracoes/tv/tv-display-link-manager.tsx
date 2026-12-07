"use client";

import { requestJson } from "@/lib/client-request";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RefreshCw, Trash2, Tv, Copy, Check, ExternalLink } from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Modal } from "@/components/modal";
import { LoadingDots } from "@/components/loading-dots";

type TvDisplayLink = {
  id: string;
  tokenPrefix: string;
  createdByName: string;
  lastUsedAt: string | null;
  createdAt: string;
};

type LinkKind = "DASHBOARD" | "RANKING";

/** Texto e endereço de cada um dos dois links — ver TvDisplayLinkKind no schema.
 * Mesmo endereço raiz (/t/CÓDIGO) nos dois, mas telas DIFERENTES —
 * app/t/[code]/page.tsx decide pelo tipo do código (ver
 * lib/require-tv-link.ts): painel principal (com propaganda) e tela cheia
 * do Ranking do mês são coisas separadas, pedido explícito, 12/2026. */
const KIND_CONFIG: Record<
  LinkKind,
  {
    title: string;
    description: string;
    /** Caminho no nível raiz do site, o mais curto possível (digitado num controle remoto). */
    path: string;
    emptyLabel: string;
    revokeDescription: string;
  }
> = {
  DASHBOARD: {
    title: "Link público da TV",
    description:
      "Pra abrir o painel principal (propaganda + métricas, com a opção de alternar pro Ranking do mês completo só na parte da direita, onde não ficam os anúncios) num dispositivo que não faz login (Smart TV, mini PC, Fire TV Stick etc.) — um código curto, fácil de digitar no controle remoto, que fica visível aqui embaixo sempre que precisar digitar de novo. Gerar um novo substitui o anterior, que para de funcionar na hora.",
    path: "t",
    emptyLabel: "Nenhum código gerado ainda.",
    revokeDescription:
      "Qualquer TV usando esse código para de abrir imediatamente. Não pode ser desfeito — só gerando um novo depois.",
  },
  RANKING: {
    title: "2º link público da TV — Ranking do mês",
    description:
      "Pra abrir uma 2ª TV com a tela CHEIA só do Ranking do mês, sem propaganda nenhuma — código PRÓPRIO, revogável sem afetar o link acima. O código tem só 3 caracteres, mais rápido de digitar no controle. Gerar um novo substitui o anterior, que para de funcionar na hora.",
    path: "t",
    emptyLabel: "Nenhum código gerado ainda.",
    revokeDescription:
      "Qualquer TV usando esse código para de abrir imediatamente. Não pode ser desfeito — só gerando um novo depois.",
  },
};

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

function CopyField({ value, mono = false }: { value: string; mono?: boolean }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }
  return (
    <div className="flex items-start gap-2 rounded-md border border-neutral-200 bg-neutral-50 px-3 py-2 dark:border-neutral-800 dark:bg-neutral-950">
      <p className={`min-w-0 flex-1 break-all text-neutral-900 dark:text-neutral-100 ${mono ? "font-mono text-sm" : "text-xs"}`}>
        {value}
      </p>
      <button type="button" onClick={copy} className="icon-btn shrink-0" aria-label="Copiar">
        {copied ? (
          <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" strokeWidth={2} />
        ) : (
          <Copy className="h-3.5 w-3.5" strokeWidth={2} />
        )}
      </button>
    </div>
  );
}

/**
 * Gerenciamento do link público (sem login) da TV — `kind` diz de qual dos
 * dois (ver KIND_CONFIG acima); os dois abrem app/t/[code]/page.tsx, que
 * escolhe a TELA pelo tipo do código (painel com propaganda, ou tela cheia
 * do Ranking do mês — ver lib/require-tv-link.ts). Rota no nível raiz do
 * site, o mais curta possível — pedido explícito: não é só o código que
 * precisa ser fácil de digitar no controle remoto, o endereço inteiro
 * também. Código curto de propósito (12 caracteres pro DASHBOARD, 3 pro
 * RANKING, ver lib/tv-display-link.ts) — o formato anterior (token de 54
 * caracteres, mesmo estilo de API key) provou ser impraticável de digitar.
 *
 * O código fica SEMPRE visível aqui embaixo (pedido explícito, 12/2026) —
 * nenhum dos dois é "mostra uma vez e esquece" como configuracoes/
 * integracoes/api-keys-manager.tsx; continua seguro pela entropia (ver
 * lib/tv-display-link.ts) e pelo rate limit, não por estar escondido de
 * quem já tem acesso a esta tela. "O" link é singular por organização POR
 * TIPO, não uma lista — gerar de novo já substitui (revoga) o anterior
 * daquele tipo, sem mexer no do outro.
 */
export function TvDisplayLinkManager({ kind, initialLink }: { kind: LinkKind; initialLink: TvDisplayLink | null }) {
  const cfg = KIND_CONFIG[kind];
  const router = useRouter();
  const [link, setLink] = useState(initialLink);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reveal, setReveal] = useState<{ displayCode: string; url: string } | null>(null);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [confirmRevoke, setConfirmRevoke] = useState(false);

  async function generate() {
    setLoading(true);
    setError(null);
    const res = await fetch("/api/tv-display-link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind }),
    });
    const data = await res.json().catch(() => ({}));
    setLoading(false);
    setConfirmRegenerate(false);

    if (!res.ok) {
      setError(data.error ?? "Erro ao gerar código");
      return;
    }

    setLink({
      id: data.id,
      tokenPrefix: data.tokenPrefix,
      createdByName: "você",
      lastUsedAt: null,
      createdAt: data.createdAt,
    });
    setReveal({
      displayCode: data.displayCode,
      url: `${window.location.origin}/${cfg.path}/${data.displayCode}`,
    });
    router.refresh();
  }

  async function revoke() {
    if (!link) return;
    const res = await requestJson(`/api/tv-display-link/${link.id}`, { method: "DELETE" });
    if (!res.ok) return;
    setLink(null);
    setConfirmRevoke(false);
    router.refresh();
  }

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-3">
        <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">{cfg.title}</h2>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">{cfg.description}</p>
      </div>

      <div className="space-y-4 rounded-lg border border-neutral-200 bg-white p-6 shadow-sm dark:border-neutral-800 dark:bg-neutral-900">
        {link ? (
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-neutral-100 dark:bg-neutral-800">
              <Tv className="h-4 w-4 text-neutral-500 dark:text-neutral-400" strokeWidth={2} />
            </div>
            <div className="min-w-0 flex-1">
              {/* Código inteiro sempre à vista (DASHBOARD e RANKING, ver
                 comentário acima) — tokenPrefix já é o código completo pros
                 dois. Grande porque é pra ler e digitar na TV. */}
              <p className="break-all font-mono text-lg font-semibold tracking-widest text-neutral-900 dark:text-neutral-100">
                {link.tokenPrefix}
                <span className="ml-3 text-xs font-normal tracking-normal text-neutral-400 dark:text-neutral-500">
                  endereço: /{cfg.path}/{link.tokenPrefix}
                </span>
              </p>
              <p className="text-xs text-neutral-400 dark:text-neutral-500">
                Gerado por {link.createdByName} em {formatDateTime(link.createdAt)} · último acesso{" "}
                {formatDateTime(link.lastUsedAt)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => window.open(`/${cfg.path}/${link.tokenPrefix}`, "_blank", "noopener,noreferrer")}
              className="btn-secondary btn-sm shrink-0"
            >
              <ExternalLink className="h-3.5 w-3.5" strokeWidth={2} />
              Abrir
            </button>
            <button type="button" onClick={() => setConfirmRegenerate(true)} className="btn-secondary btn-sm shrink-0">
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={2} />
              Gerar outro
            </button>
            <button
              type="button"
              onClick={() => setConfirmRevoke(true)}
              className="icon-btn shrink-0 hover:text-red-600 dark:hover:text-red-400"
              aria-label="Revogar código"
              title="Revogar"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-neutral-500 dark:text-neutral-400">{cfg.emptyLabel}</p>
            <button type="button" onClick={generate} disabled={loading} className="btn-primary btn-sm">
              {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2.5} />}
              {loading ? (
                <span className="inline-flex items-center gap-1">
                  Gerando
                  <LoadingDots />
                </span>
              ) : (
                "Gerar código"
              )}
            </button>
          </div>
        )}

        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      </div>

      {reveal && (
        <Modal onClose={() => setReveal(null)} maxWidth="max-w-md">
          <h2 className="mb-2 text-lg font-semibold text-neutral-900 dark:text-neutral-100">Código gerado</h2>
          <p className="mb-3 text-sm text-neutral-600 dark:text-neutral-400">
            Qualquer código anterior já parou de funcionar. Este código continua visível em Configurações → TV, caso
            precise digitar de novo.
          </p>

          <p className="field-label mb-1">Digite isso no controle da TV</p>
          <CopyField value={reveal.displayCode} mono />

          <p className="field-label mt-3 mb-1">Ou abra o endereço completo</p>
          <CopyField value={reveal.url} />

          <p className="mt-3 text-xs text-neutral-400 dark:text-neutral-500">
            Dica: se o navegador da TV permitir, defina esse endereço como página inicial — assim você só digita uma
            vez, mesmo que a TV reinicie depois.
          </p>

          <div className="mt-4 flex justify-end">
            <button onClick={() => setReveal(null)} className="btn-primary">
              Fechar
            </button>
          </div>
        </Modal>
      )}

      {confirmRegenerate && (
        <ConfirmDialog
          title="Gerar outro código?"
          description="O código atual para de funcionar imediatamente — qualquer TV ainda usando ele vai mostrar erro até você digitar o novo código nela."
          confirmLabel="Gerar outro"
          onClose={() => setConfirmRegenerate(false)}
          onConfirm={generate}
        />
      )}

      {confirmRevoke && (
        <ConfirmDialog
          title="Revogar o código público?"
          description={cfg.revokeDescription}
          confirmLabel="Revogar"
          onClose={() => setConfirmRevoke(false)}
          onConfirm={revoke}
        />
      )}
    </div>
  );
}
