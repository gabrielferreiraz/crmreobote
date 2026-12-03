"use client";

import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import Link from "next/link";
import { ChevronDown, ChevronUp, FileWarning, Lock, Maximize2, RotateCw, X } from "lucide-react";
import { DealDetail } from "@/app/(dashboard)/negocios/[id]/deal-detail";
import { EmptyState } from "@/components/empty-state";
import { Skeleton } from "@/components/skeleton";
import { DATA_CHANGED_EVENT } from "@/lib/data-changed";
import type { DealViewResult } from "@/lib/deals/deal-view";

/**
 * Visão completa do negócio num painel ao lado da lista (Kanban com a etapa
 * expandida). É o MESMO DealDetail da página /negocios/[id] — mesmas abas,
 * edição, tarefas, conversa — só que buscado por GET /api/deals/[id]/view e
 * desenhado aqui dentro, sem trocar de tela.
 *
 * Fluidez:
 * - cache curto por negócio: voltar a um negócio já visto abre na hora;
 * - passar o mouse num cartão já começa a buscar (prefetchDealView);
 * - ao trocar de negócio, o anterior fica esmaecido até o novo chegar, em vez
 *   de piscar uma tela vazia.
 */

type CacheEntry = { at: number; data: DealViewResult };

/** Abaixo disso, o que está em cache é usado sem buscar de novo. */
const FRESH_MS = 15_000;
const CACHE_LIMIT = 30;
const cache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<DealViewResult>>();

function remember(id: string, data: DealViewResult) {
  cache.delete(id);
  cache.set(id, { at: Date.now(), data });
  while (cache.size > CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

function fetchDealView(id: string): Promise<DealViewResult> {
  const pending = inflight.get(id);
  if (pending) return pending;
  const request = fetch(`/api/deals/${encodeURIComponent(id)}/view`, { cache: "no-store" })
    .then(async (res) => {
      if (res.status === 404) return { kind: "not-found" } as const;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return (await res.json()) as DealViewResult;
    })
    .then((data) => {
      remember(id, data);
      return data;
    })
    .finally(() => inflight.delete(id));
  inflight.set(id, request);
  return request;
}

/** Começa a buscar antes do clique (mouse parado em cima do cartão). */
export function prefetchDealView(id: string) {
  const cached = cache.get(id);
  if (cached && Date.now() - cached.at < FRESH_MS) return;
  fetchDealView(id).catch(() => {});
}

export function DealPanel({
  dealId,
  position,
  onPrev,
  onNext,
  onClose,
  style,
}: {
  dealId: string;
  /** "3 de 91" — posição do negócio na lista da etapa (null = não está mais nela). */
  position: { index: number; total: number } | null;
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
  onClose: () => void;
  /** Nome da View Transition do Kanban (o painel entra/sai deslizando). */
  style?: CSSProperties;
}) {
  const [shown, setShown] = useState<{ id: string; data: DealViewResult } | null>(() => {
    const cached = cache.get(dealId);
    return cached ? { id: dealId, data: cached.data } : null;
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const currentIdRef = useRef(dealId);
  const bodyRef = useRef<HTMLDivElement>(null);

  const load = useCallback((id: string, { force }: { force: boolean }) => {
    const cached = cache.get(id);
    if (cached) setShown({ id, data: cached.data });
    if (!force && cached && Date.now() - cached.at < FRESH_MS) {
      setLoading(false);
      setError(false);
      return;
    }
    if (force) cache.delete(id);
    setLoading(true);
    setError(false);
    fetchDealView(id)
      .then((data) => {
        if (currentIdRef.current !== id) return;
        setShown({ id, data });
      })
      .catch(() => {
        if (currentIdRef.current !== id) return;
        setError(true);
      })
      .finally(() => {
        if (currentIdRef.current === id) setLoading(false);
      });
  }, []);

  useEffect(() => {
    currentIdRef.current = dealId;
    // Troca de negócio: mostra o que já está em cache na hora e busca o resto.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load(dealId, { force: false });
  }, [dealId, load]);

  // Volta ao topo quando o negócio novo APARECE — não no clique, senão o
  // anterior (ainda esmaecido) daria um salto antes de sumir.
  const shownId = shown?.id ?? null;
  useLayoutEffect(() => {
    bodyRef.current?.scrollTo({ top: 0 });
  }, [shownId]);

  // Algo foi salvo (nota, tarefa, etapa, desfazer...): o que está em cache
  // pode estar velho — inclusive de outros negócios, numa ação em massa.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    function onChanged() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        cache.clear();
        load(currentIdRef.current, { force: true });
      }, 250);
    }
    window.addEventListener(DATA_CHANGED_EVENT, onChanged);
    return () => {
      window.removeEventListener(DATA_CHANGED_EVENT, onChanged);
      if (timer) clearTimeout(timer);
    };
  }, [load]);

  // Altura útil do painel — o chat do WhatsApp (que fica grudado ao lado)
  // usa isso em vez da altura da janela (ver heightClassName no DealDetail).
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    const apply = () => el.style.setProperty("--deal-panel-h", `${el.clientHeight}px`);
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const isCurrent = shown?.id === dealId;
  const switching = !!shown && !isCurrent;

  return (
    <section
      aria-label="Negócio aberto"
      style={style}
      className="kanban-fallback-enter relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-lg border border-neutral-200 bg-neutral-50/60 dark:border-neutral-800 dark:bg-neutral-950/60"
    >
      {/* Barra fina de carregamento — aparece também ao atualizar em segundo plano. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 z-30 h-0.5 overflow-hidden" aria-hidden="true">
        {loading && (
          <div className="deal-panel-progress-track h-full">
            <div className="deal-panel-progress h-full w-1/3 rounded-full bg-brand" />
          </div>
        )}
      </div>

      <header className="flex h-11 shrink-0 items-center gap-1 border-b border-neutral-200 bg-white/80 px-2 backdrop-blur dark:border-neutral-800 dark:bg-neutral-900/80">
        <div className="flex items-center">
          <button
            type="button"
            onClick={onPrev ?? undefined}
            disabled={!onPrev}
            className="icon-btn h-8 w-8 disabled:opacity-30"
            title="Negócio anterior (↑)"
            aria-label="Negócio anterior"
          >
            <ChevronUp className="h-4 w-4" strokeWidth={2} />
          </button>
          <button
            type="button"
            onClick={onNext ?? undefined}
            disabled={!onNext}
            className="icon-btn h-8 w-8 disabled:opacity-30"
            title="Próximo negócio (↓)"
            aria-label="Próximo negócio"
          >
            <ChevronDown className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>
        {position && (
          <span className="ml-1 text-xs tabular-nums text-neutral-500 dark:text-neutral-400">
            {position.index + 1} de {position.total}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Link
            href={`/negocios/${dealId}`}
            className="inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-neutral-600 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-300 dark:hover:bg-neutral-800 dark:hover:text-white"
            title="Abrir o negócio na página inteira"
          >
            <Maximize2 className="h-3.5 w-3.5" strokeWidth={2} />
            Página inteira
          </Link>
          <button type="button" onClick={onClose} className="icon-btn h-8 w-8" title="Fechar (Esc)" aria-label="Fechar negócio">
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>
      </header>

      <div ref={bodyRef} className="scrollbar-thin relative min-h-0 flex-1 overflow-y-auto overscroll-y-contain p-4">
        {error && !isCurrent ? (
          <EmptyState
            icon={FileWarning}
            title="Não foi possível abrir o negócio"
            description="Confira a conexão e tente de novo."
            action={
              <button type="button" onClick={() => load(dealId, { force: true })} className="btn-secondary">
                <RotateCw className="h-3.5 w-3.5" strokeWidth={2} />
                Tentar de novo
              </button>
            }
          />
        ) : !shown ? (
          <DealPanelSkeleton />
        ) : (
          <div
            key={shown.id}
            className={`deal-panel-swap transition-[opacity,filter] duration-300 ease-smooth ${
              switching ? "pointer-events-none opacity-50 saturate-50" : "opacity-100"
            }`}
            aria-busy={switching}
          >
            <DealPanelContent data={shown.data} />
          </div>
        )}
      </div>
    </section>
  );
}

function DealPanelContent({ data }: { data: DealViewResult }) {
  if (data.kind === "not-found") {
    return <EmptyState icon={FileWarning} title="Negócio não encontrado" description="Ele pode ter sido excluído." />;
  }
  if (data.kind === "redirect") {
    return (
      <EmptyState
        icon={Lock}
        title="Venda ganha de outro consultor"
        description="O acompanhamento desta venda é feito pelo cadastro da cota."
        action={
          <Link href={data.to} className="btn-secondary">
            Abrir cadastro
          </Link>
        }
      />
    );
  }
  if (data.kind === "restricted") {
    return (
      <EmptyState
        icon={Lock}
        title={data.dealName}
        description={`Negócio de ${data.contactName}, responsável: ${data.ownerName}. Você não tem acesso ao histórico (atividades, tarefas, valores) deste negócio.`}
      />
    );
  }
  return (
    <Suspense fallback={<DealPanelSkeleton />}>
      <DealDetail key={data.props.deal.id} {...data.props} embedded />
    </Suspense>
  );
}

/** Mesmo esqueleto da tela do negócio: cabeçalho, etapas e as duas colunas. */
function DealPanelSkeleton() {
  return (
    <div className="space-y-4" aria-hidden="true">
      <div className="card flex items-center gap-3 p-4">
        <Skeleton className="h-10 w-10 !rounded-full" />
        <div className="flex-1 space-y-2">
          <Skeleton className="h-5 w-64" />
          <Skeleton className="h-3.5 w-80" />
        </div>
        <Skeleton className="h-8 w-56" />
      </div>
      <Skeleton className="h-11 w-full" />
      <div className="grid grid-cols-3 gap-6">
        <div className="col-span-2 space-y-4">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
        <div className="space-y-4">
          <Skeleton className="h-56 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      </div>
    </div>
  );
}
