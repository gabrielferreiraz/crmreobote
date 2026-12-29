"use client";

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { flushSync } from "react-dom";
import {
  DndContext,
  DragOverlay,
  useDraggable,
  useDroppable,
  type DragEndEvent,
  type DragStartEvent,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ChevronDown, Search, AlertTriangle, Loader2, CheckSquare, Square, MousePointerClick, MouseRight, ExternalLink, X, Maximize2, Minimize2, ChevronLeft, ChevronRight, PanelRightOpen } from "lucide-react";
import { DealPanel, prefetchDealView } from "@/components/deals/deal-panel";
import { DATA_CHANGED_EVENT } from "@/lib/data-changed";
import { ErrorDialog, type ErrorType } from "@/components/error-dialog";
import { CompleteRequiredFieldsDialog } from "@/components/complete-required-fields-dialog";
import { DealBulkActions } from "@/components/deal-bulk-actions";
import { trackUse } from "@/lib/feature-usage/track";
import type { LossReasonOption } from "@/components/loss-reason-dialog";
import { formatCurrency, formatCurrencyCompact, daysSince } from "@/lib/format";
import { isStale, STALE_DEAL_ALERT_DAYS } from "@/lib/stale";
import { brazilStartOfDay } from "@/lib/timezone";
import { Avatar } from "@/components/avatar";
import { Badge, type BadgeTone } from "@/components/badge";
import { FilterPopover } from "@/components/filter-popover";
import { Select } from "@/components/select";
import { usePersistedFilters } from "@/lib/use-persisted-filters";
import { sortSelfFirst } from "@/lib/sort-self-first";
import { sortAlpha, sortActiveThenAlpha } from "@/lib/sort-alpha";
import { teamFilterOptions, resolveOwnerIdParam, SPLIT_FILTER_VALUE, SPLIT_FILTER_OPTION, type TeamOption } from "./owner-filter";
import { classifyTaskUrgency, type TaskUrgency } from "@/lib/task-urgency";
import type { PipelineQuickFilter } from "./pipeline-filters";
import { PipelineQuickFilterNotice } from "./pipeline-quick-filter-buttons";
import { useUndoToast } from "@/components/undo-provider";
import { AnimatedFire } from "@/components/animated-fire";
import { sanitizeRequiredFields, type RequirableDealField } from "@/lib/deal-required-fields";

type Stage = { id: string; name: string; color: string | null; order: number };

function isBlackNovemberStageName(name: string) {
  return name.trim().toLocaleLowerCase("pt-BR") === "black november";
}

// Mesma paleta compartilhada de components/badge.tsx — Imóvel/Veículo não
// são "bom" ou "ruim", só identidades diferentes, por isso não usam os tons
// de status (success/warning/danger).
const CREDIT_TYPE_TONE: Record<string, BadgeTone> = {
  "IMÓVEL": "success",
  "VEÍCULO": "slate",
};

export type Deal = {
  id: string;
  name: string;
  creditType: string | null;
  value: number | null;
  grossValue: number | null;
  status: "OPEN" | "WON" | "LOST";
  stageId: string;
  stageEnteredAt: string | Date;
  createdAt: string | Date;
  closedAt: string | Date | null;
  stage: { id: string; name: string; color: string | null };
  contact: { id: string; name: string; source: string | null; jobTitle: string | null };
  owner: { id: string; name: string; photoUrl: string | null };
  /** Co-responsáveis do negócio dividido. Ausente em negócio recém-criado na tela. */
  coOwners?: { id: string; name: string }[];
  nextActivity: string | null;
  taskTypes: string[];
  /** Prazo da mesma tarefa pendente que já vira nextActivity — alimenta a
   * faixa de tarefa do card (ver classifyTaskUrgency em lib/task-urgency.ts). */
  nextTaskDueAt: string | Date | null;
  hasUnreadWhatsApp: boolean;
  lossReasonId: string | null;
  lossReason: { id: string; label: string } | null;
  // Texto livre — é o que a migração do Agendor preenche (não existia
  // motivo estruturado lá). Sempre cair pra ele quando não houver
  // lossReasonId, senão negócio perdido migrado aparece sem motivo nenhum.
  lostReason: string | null;
};

/** teamId: null = sem equipe atribuída — nunca bate com nenhum "team:<id>" do filtro (ver ./owner-filter.ts). */
type MemberOption = { id: string; name: string; active: boolean; teamId: string | null };
type LabelOption = { label: string };

// Sentinela impossível — mesmo truque de deals-list.tsx: combinar um
// responsável específico com "somente ativos/inativos" contraditório entre
// si (a pessoa escolhida não bate com o status escolhido) precisa dar ZERO
// negócios, não cair de volta pra "sem filtro de responsável".
const IMPOSSIBLE_OWNER_ID = "__none__";

// Referência estável pra etapas sem nenhum negócio carregado — evitar criar
// um array novo a cada render aqui deixa o memo() do StageColumn (ver abaixo)
// de fato pular o re-render dessas colunas quando nada relevante mudou.
const EMPTY_DEALS: Deal[] = [];

// Por coluna, não pro pipeline inteiro — cada etapa busca sua própria página
// (com "Carregar mais" independente) em vez do Kanban buscar o funil OPEN
// inteiro numa consulta só, que não escala com dezenas de milhares de
// negócios reais (ver app/(dashboard)/pipeline/page.tsx pro mesmo tamanho
// usado na 1ª carga, feita no servidor).
const KANBAN_STAGE_PAGE_SIZE = 60;
// Teto da busca inicial/ao trocar filtro — uma consulta só (ver comentário
// em page.tsx sobre por que não é mais uma por etapa), agrupada por etapa no
// cliente depois. Precisa bater com KANBAN_INITIAL_CAP em page.tsx (a mesma
// ideia, só que ali é a carga inicial do servidor).
const KANBAN_INITIAL_CAP = 400;
const SEARCH_DEBOUNCE_MS = 300;
const RIGHT_CLICK_HINT_DISMISSED_KEY = "pipeline-right-click-hint-dismissed";

// Transição da etapa expandida (View Transitions nativa do navegador): a
// coluna clicada "viaja" da posição dela no funil até a lateral, crescendo,
// enquanto as outras se apagam e o painel do negócio desliza para dentro.
// Os nomes abaixo casam com as regras html.kanban-vt em globals.css.
const FOCUS_STAGE_VT = "kanban-focus-stage";
const DEAL_AREA_VT = "kanban-deal-area";
const FOCUS_STAGE_STYLE = { viewTransitionName: FOCUS_STAGE_VT } as CSSProperties;
const DEAL_AREA_STYLE = { viewTransitionName: DEAL_AREA_VT } as CSSProperties;

// Rolagem lembrada (sessionStorage = só esta aba): entrar num negócio e
// voltar ao funil reabre cada coluna — e a fileira de etapas — onde estavam.
const SCROLL_KEY_PREFIX = "kanban-scroll:";
function readSavedScroll(key: string): number | null {
  try {
    const raw = sessionStorage.getItem(SCROLL_KEY_PREFIX + key);
    const value = raw == null ? NaN : Number(raw);
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}
function saveScroll(key: string, value: number) {
  try {
    if (value > 0) sessionStorage.setItem(SCROLL_KEY_PREFIX + key, String(Math.round(value)));
    else sessionStorage.removeItem(SCROLL_KEY_PREFIX + key);
  } catch {
    // Armazenamento indisponível (aba anônima/bloqueado): só não lembra.
  }
}

function stageColumnElement(stageId: string) {
  return document.querySelector<HTMLElement>(`[data-stage-column="${CSS.escape(stageId)}"]`);
}

/**
 * Roda `update` dentro de uma View Transition. `focusBefore`/`focusAfter`:
 * coluna do funil (fechado) que faz par com a coluna expandida — antes de
 * expandir ou depois de recolher. `direction`: só a troca de etapa dentro do
 * modo expandido (ver goToStage) usa isso — soma uma classe extra que faz a
 * etapa (e o negócio aberto ao lado) deslizarem pro lado certo em vez de só
 * cross-fade, como se estivesse "passando a página" do funil (ver regras
 * html.kanban-vt-next/-prev em globals.css). Sem suporte no navegador ou com
 * "reduzir movimento" ligado, só aplica a mudança (sem animação).
 */
function animateKanbanLayout(
  update: () => void,
  focus?: { before?: string | null; after?: string | null },
  direction?: "prev" | "next",
) {
  const doc = document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } };
  if (typeof doc.startViewTransition !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    update();
    return;
  }
  const marked: HTMLElement[] = [];
  const mark = (stageId: string | null | undefined, reveal: boolean) => {
    const el = stageId ? stageColumnElement(stageId) : null;
    if (!el || el.style.getPropertyValue("view-transition-name")) return;
    if (reveal) el.scrollIntoView({ block: "nearest", inline: "nearest" });
    el.style.setProperty("view-transition-name", FOCUS_STAGE_VT);
    marked.push(el);
  };
  mark(focus?.before, false);
  const root = document.documentElement;
  root.classList.add("kanban-vt");
  const directionClass = direction ? `kanban-vt-${direction}` : null;
  if (directionClass) root.classList.add(directionClass);
  const transition = doc.startViewTransition(() => {
    flushSync(update);
    mark(focus?.after, true);
  });
  transition.finished.finally(() => {
    root.classList.remove("kanban-vt");
    if (directionClass) root.classList.remove(directionClass);
    // A mesma coluna (mesmo nó do DOM) passa do funil para o modo expandido:
    // se agora ela é a expandida, o nome continua sendo dela.
    for (const el of marked) if (el.dataset.expanded !== "true") el.style.removeProperty("view-transition-name");
  });
}
// Precisa bater EXATAMENTE com os valores iniciais dos useState de
// search/ownerFilter/sourceFilter/jobTitleFilter/noValueOnly/sort logo
// abaixo — é contra isso que o filtro restaurado do localStorage é
// comparado pra decidir se a 1ª busca pós-hidratação pode ser pulada (ver
// o efeito de busca principal).
const KANBAN_DEFAULT_FILTERS_JSON = JSON.stringify({
  search: "",
  ownerFilter: "",
  ownerStatusFilter: "",
  sourceFilter: "",
  jobTitleFilter: "",
  noValueOnly: false,
  sort: "",
});

export function KanbanBoard({
  pipelineId,
  stages,
  initialDealsByStage,
  initialCountByStage,
  initialSumByStage,
  initialWithTaskByStage,
  initialDataLoaded,
  members,
  /** "Equipe: <nome>" no filtro de Responsável — já vem vazio de page.tsx pra quem não é Supervisor/Gerente/Dono. */
  teams,
  currentUserId,
  leadSources,
  jobTitles,
  newDeal,
  onNewDealConsumed,
  quickFilter,
  onToggleQuickFilter,
  onTotalsChange,
  reloadToken,
  toolbarRight,
  pipelines,
  lossReasons,
  canBulkMessage,
  creditTypes,
}: {
  pipelineId: string;
  stages: Stage[];
  initialDealsByStage: Record<string, Deal[]>;
  initialCountByStage: Record<string, number>;
  /** Soma de valor OPEN por etapa (banco, não só o carregado) — corrige o
   * cabeçalho da coluna, que antes somava só os cards já carregados numa
   * página (errado em qualquer etapa com mais de uma página). */
  initialSumByStage: Record<string, number>;
  /** Quantos negócios de cada etapa têm ao menos uma tarefa pendente —
   * "saúde da etapa" (barra no cabeçalho da coluna). */
  initialWithTaskByStage: Record<string, number>;
  /** False quando o servidor priorizou a Lista; o Kanban carrega somente
   * quando o usuario abrir esta visualizacao. */
  initialDataLoaded: boolean;
  members: MemberOption[];
  teams: TeamOption[];
  currentUserId?: string;
  /** Listas canônicas (Configurações → Origens/Cargos) — as opções do filtro
   * não podem depender só do que já carregou na tela: com paginação por
   * coluna, uma etapa com poucos itens carregados não teria as opções que só
   * aparecem em outra etapa. */
  leadSources: LabelOption[];
  jobTitles: LabelOption[];
  /** Filtro rápido único elevado pra pipeline-view.tsx (Ação hoje/Sem
   * tarefa/Parados +14d), sincronizado com a URL — substitui o antigo toggle
   * local "Só parados". null = nenhum filtro rápido ativo. */
  quickFilter: PipelineQuickFilter | null;
  /** Alterna o filtro rápido único (ver pipeline-view.tsx) — os botões Ação
   * hoje/Sem tarefa/Parados +14d ficam aqui na fileira de busca (ver JSX
   * abaixo), não mais em tiles grandes lá em cima. */
  onToggleQuickFilter: (value: PipelineQuickFilter) => void;
  /** Soma/contagem de valor aberto que bate com o filtro ATUAL do Kanban (o
   * mesmo que alimenta o cabeçalho de cada coluna) — reportado pro pai a
   * cada mudança pra alimentar o card "Valor em aberto" (ver
   * pipeline-view.tsx). Sem isso, aquele card mostrava sempre o total do
   * funil inteiro (carga inicial do servidor), mesmo com busca/filtro/
   * filtro rápido aplicados escondendo a maior parte dos negócios — o valor
   * exibido não batia com o que a tela realmente mostrava. */
  onTotalsChange?: (totals: { sum: number; count: number }) => void;
  /** Entrega única de "acabou de criar esse negócio" (ver pipeline-view.tsx)
   * — KanbanBoard é dono do próprio estado por coluna agora, então o pai não
   * pode mais empurrar direto num array. Consumido uma vez (onNewDealConsumed
   * limpa no pai), mesmo padrão do openNewDeal/router.replace já usado nesta
   * tela. */
  newDeal: Deal | null;
  onNewDealConsumed: () => void;
  /** Sobe a cada evento ao vivo relevante (ver pipeline-view.tsx#useDealsLive)
   * — só entra nas dependências do efeito de busca abaixo pra forçar um
   * refetch completo, mesmo padrão de `reloadToken` em deals-list.tsx. */
  reloadToken?: number;
  /** Kanban/Lista + Importar/Histórico (ver pipeline-view.tsx) — renderizado
   * dentro da MESMA fileira da busca/filtros, não mais numa linha própria
   * acima: pedido explícito ("na mesma div, não em linhas diferentes"). */
  toolbarRight?: ReactNode;
  /** Ações em massa (ver components/deal-bulk-actions.tsx) — "Trocar de funil" precisa da lista completa; o funil atual é filtrado fora lá dentro. */
  pipelines: { id: string; name: string; stages: { id: string; name: string }[] }[];
  lossReasons: LossReasonOption[];
  canBulkMessage: boolean;
  /** {id, label} (não LabelOption) — repassado direto pro Select de
   * CompleteRequiredFieldsDialog abaixo, que precisa do id. */
  creditTypes: { id: string; label: string }[];
}) {
  const [activeDeal, setActiveDeal] = useState<Deal | null>(null);
  const [pending, setPending] = useState(false);
  // Modal (não mais só uma linha vermelha discreta acima do board, fácil de
  // não notar — foi relatado como "faltou o modal desse erro, ou ao menos o
  // popup") — mesmo padrão de components/error-dialog.tsx já usado em
  // contato/negócio.
  const [moveError, setMoveError] = useState<{ message: string; type?: ErrorType; details?: string } | null>(null);
  // Menu do botão direito. Único pro board inteiro (não um por card): com
  // seleção ativa ele mostra as AÇÕES EM MASSA, que dependem do estado e dos
  // diálogos daqui. Posição em coordenadas da janela (position:fixed) — o
  // card vive numa coluna com scroll e overflow escondido, onde um menu
  // posicionado por dentro ficaria cortado justamente nas bordas.
  const [cardMenu, setCardMenu] = useState<{ x: number; y: number; stageId: string; dealId: string; dealName: string } | null>(null);
  // Dica "Novidade" apontando pro menu do botão direito — a função já existe
  // (arquivar, mudar etapa, mensagem em massa...) mas quase ninguém clica com
  // o botão direito num card espontaneamente. Mostra uma vez por navegador
  // (localStorage, mesmo padrão de components/install-pwa-prompt.tsx) e some
  // sozinha assim que a pessoa de fato abrir o menu (ver openCardMenu abaixo)
  // — nesse ponto ela já descobriu, insistir viraria propaganda chata.
  const [showRightClickHint, setShowRightClickHint] = useState(false);
  useEffect(() => {
    try {
      if (localStorage.getItem(RIGHT_CLICK_HINT_DISMISSED_KEY)) return;
    } catch {
      // localStorage indisponível — segue e mostra mesmo assim (pior caso: reaparece em outra visita)
    }
    // Só em computador (mouse de verdade, com botão direito): no tablet e no
    // celular não existe esse gesto, então a dica nem aparece.
    try {
      if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    } catch {
      return;
    }
    const timeout = setTimeout(() => setShowRightClickHint(true), 1200);
    return () => clearTimeout(timeout);
  }, []);
  const dismissRightClickHint = useCallback(() => {
    setShowRightClickHint(false);
    try {
      localStorage.setItem(RIGHT_CLICK_HINT_DISMISSED_KEY, "1");
    } catch {
      // sem localStorage, só não persiste — não quebra o dismiss desta sessão
    }
  }, []);
  const [requiredFieldsPrompt, setRequiredFieldsPrompt] = useState<{
    dealIds: string[];
    targetStageId: string;
    missingFields: RequirableDealField[];
    submitting: boolean;
  } | null>(null);
  const pushUndoToast = useUndoToast();
  // false só durante a janela entre montar e a 1ª busca pós-restauração do
  // localStorage terminar (ver usePersistedFilters abaixo) — sem isso, quem
  // volta pra esta tela com um filtro salvo via localStorage vê TODOS os
  // negócios (initialDealsByStage, sem filtro nenhum — o servidor não sabe
  // do localStorage) por um instante, até a busca filtrada terminar e trocar
  // as colunas debaixo do usuário. `stagesLoading` sozinho não resolve: ele
  // já existia, mas só controla um spinner ao lado da busca — o board errado
  // continuava visível por baixo enquanto isso. Uma vez true, nunca mais
  // volta a false (troca de filtro pelo usuário depois mostra stagesLoading
  // normalmente, sem esconder o board antigo — só a 1ª carga precisa desse
  // cuidado extra).
  const [filtersReady, setFiltersReady] = useState(false);
  // Mouse: começa a arrastar assim que o ponteiro se move um pouco (não
  // precisa segurar). Toque: precisa segurar ~escondido uns 250ms parado —
  // senão TODO arrastar de dedo (inclusive um simples scroll da lista pro
  // lado) virava início de drag, e dava pra rolar o funil no celular.
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
  );

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [ownerFilter, setOwnerFilter] = useState("");
  // Ativos/inativos (pedido explícito: "vai mostrar os negócios de
  // consultores ativos ou só de inativos, e os dois") — mesmo mecanismo já
  // existente na Lista (ver deals-list.tsx), eixo independente de QUAL
  // responsável (ownerFilter): dá pra combinar os dois (uma pessoa
  // específica + status) ou usar só o status sozinho (todos os inativos, de
  // qualquer um).
  const [ownerStatusFilter, setOwnerStatusFilter] = useState<"" | "active" | "inactive">("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [jobTitleFilter, setJobTitleFilter] = useState("");
  const [noValueOnly, setNoValueOnly] = useState(false);
  // Valor/Parado/Urgência (ver lib/task-urgency.ts) — não sincronizado com a
  // URL de propósito: só o quickFilter (elevado pra pipeline-view.tsx) precisa
  // ser linkável (card "Exige ação" do Início), ordenação é preferência de
  // sessão da tela, não um estado que faça sentido compartilhar por link.
  const [sort, setSort] = useState<"" | "value" | "stale" | "urgency">("");

  const [dealsByStage, setDealsByStage] = useState<Record<string, Deal[]>>(initialDealsByStage);
  const [countByStage, setCountByStage] = useState<Record<string, number>>(initialCountByStage);
  // "Saúde da etapa" — só atualiza numa busca completa (troca de filtro,
  // pipeline ou 1ª carga), nunca durante mover-por-drag/"carregar mais": o
  // ganho de manter essas duas contagens sempre exatas em toda interação
  // otimista não compensa a complexidade (uma coluna que mudou por drag
  // corrige sozinha assim que o usuário troca um filtro ou recarrega).
  const [sumByStage, setSumByStage] = useState<Record<string, number>>(initialSumByStage);
  const [withTaskByStage, setWithTaskByStage] = useState<Record<string, number>>(initialWithTaskByStage);
  const [stagesLoading, setStagesLoading] = useState(false);
  const [loadingMoreStages, setLoadingMoreStages] = useState<Set<string>>(new Set());

  // ── Seleção em massa ────────────────────────────────────────────────
  // Desligada por padrão: com as caixas sempre visíveis, o card fica mais
  // pesado de ler e o clique de "abrir o negócio" (o uso de longe mais
  // comum) passa a disputar espaço com um controle que quase nunca é usado.
  // Pedido explícito: um botão liga o modo e aí aparecem as caixinhas.
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // Âncora do shift POR ETAPA (não global): o intervalo "daqui até ali" só
  // faz sentido dentro de uma mesma coluna, que é onde existe uma ordem
  // visível. Guardar uma âncora só, global, faria um shift depois de trocar
  // de coluna marcar um intervalo que o usuário nunca viu junto.
  const [shiftAnchorByStage, setShiftAnchorByStage] = useState<Record<string, string>>({});
  const [selectingAllStage, setSelectingAllStage] = useState<string | null>(null);
  const [selectionNotice, setSelectionNotice] = useState<string | null>(null);
  // Força uma busca completa depois de uma ação em massa (mesma porta de
  // entrada do `reloadToken` que vem do pai, ver o efeito de busca abaixo).
  const [bulkReloadToken, setBulkReloadToken] = useState(0);

  // Etapa expandida: a coluna ocupa a tela com a lista de negócios e o
  // negócio clicado abre ao lado (components/deals/deal-panel.tsx), sem trocar
  // de página. Fica na URL (?etapa=&negocio=) para sobreviver ao F5.
  const searchParams = useSearchParams();
  const [expandedStageIdRaw, setExpandedStageId] = useState<string | null>(() => searchParams.get("etapa"));
  const [openDealIdRaw, setOpenDealId] = useState<string | null>(() => searchParams.get("negocio"));
  // Etapa que não existe neste funil (troca de funil, link velho) = nada expandido.
  const expandedStageId = expandedStageIdRaw && stages.some((s) => s.id === expandedStageIdRaw) ? expandedStageIdRaw : null;
  const openDealId = expandedStageId ? openDealIdRaw : null;

  // Lidos pelos handlers estáveis abaixo (sem entrar nas deps do memo).
  const expandedStageIdRef = useRef(expandedStageId);
  const openDealIdRef = useRef(openDealId);
  useEffect(() => {
    expandedStageIdRef.current = expandedStageId;
    openDealIdRef.current = openDealId;
  });

  const expandStage = useCallback((stageId: string) => {
    trackUse("pipeline.etapa.expandir");
    animateKanbanLayout(
      () => {
        setExpandedStageId(stageId);
        setOpenDealId(null);
      },
      { before: stageId },
    );
  }, []);
  const collapseStage = useCallback(() => {
    const leaving = expandedStageIdRef.current;
    animateKanbanLayout(
      () => {
        setExpandedStageId(null);
        setOpenDealId(null);
      },
      { after: leaving },
    );
  }, []);
  const openDealInPanel = useCallback((dealId: string) => {
    const current = openDealIdRef.current;
    if (current === dealId) return;
    trackUse("pipeline.etapa.abrir-negocio");
    // 1º negócio: o painel entra com a transição. Trocando entre negócios, o
    // próprio painel cuida da troca (sem mexer no layout).
    if (current) setOpenDealId(dealId);
    else animateKanbanLayout(() => setOpenDealId(dealId));
  }, []);
  const closeDealPanel = useCallback(() => {
    animateKanbanLayout(() => setOpenDealId(null));
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (expandedStageId) params.set("etapa", expandedStageId);
    else params.delete("etapa");
    if (openDealId) params.set("negocio", openDealId);
    else params.delete("negocio");
    const qs = params.toString();
    const next = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    if (next !== `${window.location.pathname}${window.location.search}`) window.history.replaceState(null, "", next);
  }, [expandedStageId, openDealId]);

  function clearSelection() {
    setSelectedIds(new Set());
    setShiftAnchorByStage({});
    setSelectionNotice(null);
  }

  function exitSelectionMode() {
    clearSelection();
    setSelectionMode(false);
  }

  /**
   * Clique numa caixa. Com Shift, marca/desmarca o intervalo inteiro entre
   * a última caixa clicada NAQUELA coluna e esta — mesma mecânica que a
   * Lista já tinha, só que por etapa (ver shiftAnchorByStage).
   */
  function toggleSelect(stageId: string, dealId: string, shiftKey: boolean) {
    const columnDeals = dealsByStage[stageId] ?? [];
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const isSelecting = !next.has(dealId);
      const anchor = shiftAnchorByStage[stageId];

      if (shiftKey && anchor && anchor !== dealId) {
        const from = columnDeals.findIndex((d) => d.id === anchor);
        const to = columnDeals.findIndex((d) => d.id === dealId);
        if (from !== -1 && to !== -1) {
          for (let i = Math.min(from, to); i <= Math.max(from, to); i++) {
            if (isSelecting) next.add(columnDeals[i].id);
            else next.delete(columnDeals[i].id);
          }
          return next;
        }
      }

      if (isSelecting) next.add(dealId);
      else next.delete(dealId);
      return next;
    });
    setShiftAnchorByStage((prev) => ({ ...prev, [stageId]: dealId }));
  }

  /**
   * "Selecionar todos da etapa" — pega TODOS os negócios daquela coluna no
   * banco, não só os que já estão carregados na tela (o Kanban carrega uma
   * página por coluna). Busca só os IDs, numa consulta (ver
   * GET /api/deals/stage-ids), justamente pra não baixar milhares de
   * negócios inteiros que ninguém vai desenhar.
   *
   * Vai com os MESMOS filtros ativos da tela: "todos da etapa" precisa
   * significar "todos os que esta coluna está mostrando" — com um filtro de
   * responsável ligado, arrastar negócio de outra pessoa pra dentro da
   * seleção seria exatamente a ação em massa surpresa que não pode existir.
   */
  async function toggleSelectAllStage(stageId: string) {
    const columnDeals = dealsByStage[stageId] ?? [];
    const total = countByStage[stageId] ?? columnDeals.length;
    const allLoadedSelected = columnDeals.length > 0 && columnDeals.every((d) => selectedIds.has(d.id));

    // Já estava tudo marcado → o clique agora desmarca a coluna inteira.
    if (allLoadedSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const d of columnDeals) next.delete(d.id);
        return next;
      });
      setSelectionNotice(null);
      return;
    }

    // Coluna inteira já está na tela — não precisa ir ao servidor.
    if (columnDeals.length >= total) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const d of columnDeals) next.add(d.id);
        return next;
      });
      return;
    }

    trackUse("pipeline.selecao.etapa-inteira");
    setSelectingAllStage(stageId);
    setSelectionNotice(null);
    try {
      const params = buildFilterParams(filtersRef.current);
      params.set("stageId", stageId);
      const res = await fetch(`/api/deals/stage-ids?${params.toString()}`);
      if (!res.ok) {
        setSelectionNotice("Não foi possível selecionar a etapa inteira. Tente de novo.");
        return;
      }
      const data = (await res.json()) as { ids: string[]; truncated: boolean; max: number };
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const id of data.ids) next.add(id);
        return next;
      });
      if (data.truncated) {
        setSelectionNotice(
          `Etapa grande demais pra selecionar de uma vez — marcados os primeiros ${data.max.toLocaleString("pt-BR")} negócios.`,
        );
      }
    } catch {
      setSelectionNotice("Falha de conexão ao selecionar a etapa inteira.");
    } finally {
      setSelectingAllStage(null);
    }
  }

  // Ressincroniza quando o pipeline ativo muda (troca de funil no seletor) —
  // page.tsx já busca de novo com o pipeline certo, isso só reflete no client.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDealsByStage(initialDealsByStage);
    setCountByStage(initialCountByStage);
    setSumByStage(initialSumByStage);
    setWithTaskByStage(initialWithTaskByStage);
  }, [initialDealsByStage, initialCountByStage, initialSumByStage, initialWithTaskByStage]);

  // Entrega única do negócio recém-criado (ver comentário na prop acima).
  useEffect(() => {
    if (!newDeal) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDealsByStage((prev) => ({
      ...prev,
      [newDeal.stageId]: [newDeal, ...(prev[newDeal.stageId] ?? [])],
    }));
    setCountByStage((prev) => ({ ...prev, [newDeal.stageId]: (prev[newDeal.stageId] ?? 0) + 1 }));
    onNewDealConsumed();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newDeal]);

  // Reporta a soma/contagem total (todas as etapas) pro pai toda vez que
  // sumByStage/countByStage mudam — carga inicial, troca de filtro OU criação
  // de negócio (a entrega acima já soma no countByStage, mas não no
  // sumByStage: o valor do negócio recém-criado só entra na soma na próxima
  // busca completa, mesma simplificação de "saúde da etapa" logo abaixo,
  // comentada onde sumByStage é declarado). Mover por drag não muda o total
  // (negócio continua aberto, só troca de coluna), por isso não precisa
  // entrar nas dependências.
  useEffect(() => {
    onTotalsChange?.({
      sum: Object.values(sumByStage).reduce((acc, v) => acc + v, 0),
      count: Object.values(countByStage).reduce((acc, v) => acc + v, 0),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sumByStage, countByStage]);

  // "Eu" sempre em primeiro no filtro de Responsável — acha a si mesmo na
  // hora, sem procurar o próprio nome no meio da lista de consultores.
  // Ativos primeiro, depois inativos, cada grupo em ordem alfabética própria
  // (pedido explícito) — mesmo raciocínio de deals-list.tsx.
  const orderedMembers = useMemo(
    () => sortSelfFirst(sortActiveThenAlpha(members, (m) => m.name), currentUserId),
    [members, currentUserId],
  );

  // Origem/Cargo: lista canônica (Configurações) unida com o que já apareceu
  // na tela — cobre valor "antigo" fora da lista editável sem precisar de
  // uma consulta extra só pra isso. Mesmo raciocínio de contacts-table.tsx.
  const sourceOptions = useMemo(() => {
    const set = new Set(leadSources.map((s) => s.label));
    for (const deals of Object.values(dealsByStage)) {
      for (const d of deals) if (d.contact.source) set.add(d.contact.source);
    }
    return sortAlpha(Array.from(set), (s) => s);
  }, [dealsByStage, leadSources]);

  const jobTitleOptions = useMemo(() => {
    const set = new Set(jobTitles.map((j) => j.label));
    for (const deals of Object.values(dealsByStage)) {
      for (const d of deals) if (d.contact.jobTitle) set.add(d.contact.jobTitle);
    }
    return sortAlpha(Array.from(set), (j) => j);
  }, [dealsByStage, jobTitles]);

  const hasFilters =
    !!search || !!ownerFilter || !!ownerStatusFilter || !!sourceFilter || !!jobTitleFilter || noValueOnly || !!sort;

  // Lembra o filtro usado da última vez nesta tela (F5, fechar a aba e
  // voltar, ou navegar pra outra tela e voltar) — ver lib/use-persisted-filters.ts.
  // quickFilter fica de fora de propósito: já vem controlado pela URL (ver
  // pipeline-view.tsx), persistir os dois em paralelo daria dois "últimos
  // valores lembrados" competindo.
  const persistedFilterValues = { search, ownerFilter, ownerStatusFilter, sourceFilter, jobTitleFilter, noValueOnly, sort };
  const { hydrated } = usePersistedFilters("pipeline-kanban", persistedFilterValues, (saved) => {
    if (saved.search !== undefined) setSearch(saved.search);
    if (saved.ownerFilter !== undefined) setOwnerFilter(saved.ownerFilter);
    if (saved.ownerStatusFilter !== undefined) setOwnerStatusFilter(saved.ownerStatusFilter);
    if (saved.sourceFilter !== undefined) setSourceFilter(saved.sourceFilter);
    if (saved.jobTitleFilter !== undefined) setJobTitleFilter(saved.jobTitleFilter);
    if (saved.noValueOnly !== undefined) setNoValueOnly(saved.noValueOnly);
    if (saved.sort !== undefined) setSort(saved.sort);
  });

  function clearFilters() {
    setSearch("");
    setOwnerFilter("");
    setOwnerStatusFilter("");
    setSourceFilter("");
    setJobTitleFilter("");
    setNoValueOnly(false);
    setSort("");
  }

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  // Mantém os filtros atuais acessíveis fora de um efeito reativo (ver
  // handleLoadMore abaixo) — sem isso, "Carregar mais" precisaria entrar nas
  // dependências do useCallback, e sua identidade mudaria a cada tecla
  // digitada, quebrando o memo() de StageColumn (ver comentário mais abaixo).
  const filtersRef = useRef({
    debouncedSearch,
    ownerFilter,
    ownerStatusFilter,
    sourceFilter,
    jobTitleFilter,
    noValueOnly,
    sort,
    quickFilter,
  });
  useEffect(() => {
    filtersRef.current = {
      debouncedSearch,
      ownerFilter,
      ownerStatusFilter,
      sourceFilter,
      jobTitleFilter,
      noValueOnly,
      sort,
      quickFilter,
    };
  }, [debouncedSearch, ownerFilter, ownerStatusFilter, sourceFilter, jobTitleFilter, noValueOnly, sort, quickFilter]);

  // Mesmo motivo do filtersRef acima: handleLoadMore precisa saber quantos
  // negócios cada coluna já tem carregado (pro `skip`) sem depender de
  // dealsByStage no useCallback.
  const dealsByStageRef = useRef(dealsByStage);
  useEffect(() => {
    dealsByStageRef.current = dealsByStage;
  }, [dealsByStage]);

  function buildFilterParams(filters: typeof filtersRef.current) {
    const params = new URLSearchParams();
    params.set("pipelineId", pipelineId);
    params.set("status", "OPEN");
    if (filters.debouncedSearch) params.set("q", filters.debouncedSearch);
    // Combina responsável (pessoa OU equipe inteira) + status ativo/inativo —
    // ver ./owner-filter.ts (mesma função em deals-list.tsx). /api/deals já
    // aceita "ownerId" como lista separada por vírgula (ver
    // app/api/deals/route.ts), então uma equipe inteira vira essa lista.
    const ownerIdParam = resolveOwnerIdParam(filters.ownerFilter, filters.ownerStatusFilter, members, IMPOSSIBLE_OWNER_ID);
    if (ownerIdParam !== null) params.set("ownerId", ownerIdParam);
    if (filters.ownerFilter === SPLIT_FILTER_VALUE) params.set("splitOnly", "1");
    if (filters.sourceFilter) params.set("source", filters.sourceFilter);
    if (filters.jobTitleFilter) params.set("jobTitle", filters.jobTitleFilter);
    if (filters.noValueOnly) params.set("noValue", "1");
    if (filters.sort) params.set("sort", filters.sort);
    // Filtro rápido único elevado pra pipeline-view.tsx (ver pipeline-filters.ts)
    // — traduzido aqui pros mesmos parâmetros que Início/API já entendem.
    switch (filters.quickFilter) {
      case "acao-hoje": {
        const todayStart = brazilStartOfDay(new Date());
        const tomorrowStart = new Date(todayStart.getTime() + 86_400_000);
        params.set("taskDueBefore", tomorrowStart.toISOString());
        break;
      }
      case "sem-tarefa":
        params.set("hasNoOpenTask", "1");
        break;
      case "parados-14d":
        params.set("stageEnteredBefore", new Date(Date.now() - STALE_DEAL_ALERT_DAYS * 86_400_000).toISOString());
        break;
    }
    return params;
  }

  // 1ª renderização já tem os dados certos (vieram prontos do servidor, sem
  // nenhum destes filtros locais aplicado) — sem essa guarda, esse efeito
  // dispararia uma busca redundante assim que montasse.
  const skipNextFetch = useRef(initialDataLoaded);

  useEffect(() => {
    // Espera a restauração do localStorage terminar (ver usePersistedFilters
    // acima) antes de decidir buscar ou não — decidir com base no valor
    // ainda-não-restaurado é exatamente o que fazia essa 1ª busca pós-
    // restauração ficar refém de um outro efeito disparar por acaso (ou não
    // disparar nunca), deixando a tela presa mostrando os dados SEM filtro
    // até o usuário mexer no filtro de novo manualmente.
    if (!hydrated) return;
    if (skipNextFetch.current) {
      skipNextFetch.current = false;
      // Só pula esta 1ª busca se o que foi restaurado (ou a ausência de
      // qualquer coisa salva) bate exatamente com o que o servidor já usou
      // pra montar initialDealsByStage — senão os dados iniciais (sem
      // filtro local nenhum) ficam desatualizados pra sempre.
      if (JSON.stringify(persistedFilterValues) === KANBAN_DEFAULT_FILTERS_JSON) {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setFiltersReady(true);
        return;
      }
    }
    // Sair da tela (ou trocar de filtro) derruba as DUAS consultas, não só
    // ignora a resposta — as duas varrem o funil inteiro (ver o comentário
    // logo abaixo sobre o pool de conexões, que é justamente o recurso que
    // uma busca abandonada continuaria ocupando).
    const controller = new AbortController();
    setStagesLoading(true);
    const filters = {
      debouncedSearch,
      ownerFilter,
      ownerStatusFilter,
      sourceFilter,
      jobTitleFilter,
      noValueOnly,
      sort,
      quickFilter,
    };

    // Duas consultas no total (não uma por coluna) — ver o mesmo motivo em
    // page.tsx: N consultas em paralelo (uma por etapa) chegou a estourar o
    // timeout de transação por operação com o pool de conexões sobrecarregado.
    const dealsParams = buildFilterParams(filters);
    dealsParams.set("limit", String(KANBAN_INITIAL_CAP));
    dealsParams.set("includeSummary", "0");
    const countsParams = buildFilterParams(filters);

    Promise.all([
      fetch(`/api/deals?${dealsParams.toString()}`, { signal: controller.signal }).then(async (res) =>
        res.ok ? ((await res.json()) as Deal[]) : [],
      ),
      fetch(`/api/deals/stage-counts?${countsParams.toString()}`, { signal: controller.signal }).then(async (res) =>
        res.ok
          ? ((await res.json()) as {
              counts: Record<string, { count: number; sumValue: number }>;
              withTaskCounts: Record<string, number>;
            })
          : { counts: {}, withTaskCounts: {} },
      ),
    ])
      .then(([deals, stageStats]) => {
        const byStage: Record<string, Deal[]> = {};
        for (const deal of deals) (byStage[deal.stageId] ??= []).push(deal);
        setDealsByStage(byStage);
        const counts: Record<string, number> = {};
        const sums: Record<string, number> = {};
        for (const [stageId, stats] of Object.entries(stageStats.counts)) {
          counts[stageId] = stats.count;
          sums[stageId] = stats.sumValue;
        }
        setCountByStage(counts);
        setSumByStage(sums);
        setWithTaskByStage(stageStats.withTaskCounts);
      })
      .catch(() => {}) // abort (ou falha de rede) — mantém o board anterior na tela
      .finally(() => {
        if (controller.signal.aborted) return;
        setStagesLoading(false);
        setFiltersReady(true);
      });

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    hydrated,
    debouncedSearch,
    ownerFilter,
    ownerStatusFilter,
    sourceFilter,
    jobTitleFilter,
    noValueOnly,
    sort,
    quickFilter,
    pipelineId,
    reloadToken,
    bulkReloadToken,
  ]);

  // Identidade estável (deps vazias) — lida com filtros/contagem carregada
  // via ref em vez de closure, pra não recriar a função (e derrubar o
  // memo() de StageColumn) a cada tecla digitada num filtro.
  const handleLoadMore = useCallback(async (stageId: string) => {
    setLoadingMoreStages((prev) => new Set(prev).add(stageId));
    try {
      const params = buildFilterParams(filtersRef.current);
      params.set("stageId", stageId);
      const currentLength = dealsByStageRef.current[stageId]?.length ?? 0;
      params.set("skip", String(currentLength));
      params.set("limit", String(KANBAN_STAGE_PAGE_SIZE));
      params.set("includeSummary", "0");
      const res = await fetch(`/api/deals?${params.toString()}`);
      if (!res.ok) return;
      const more: Deal[] = await res.json();
      setDealsByStage((prev) => {
        const current = prev[stageId] ?? [];
        // Descarta o que já está na coluna. A ordenação no servidor agora tem
        // desempate por id (ver DEAL_ORDER_TIEBREAK em lib/deals/list-query.ts),
        // o que resolve o empate; o que ISTO cobre é outra coisa: paginação
        // por `skip` escorrega quando alguém cria um negócio enquanto a
        // pessoa rola a coluna — a linha nova entra antes do offset e empurra
        // uma já carregada pra página seguinte. Sem o filtro, essa repetida
        // viraria um segundo card com a mesma key.
        const seen = new Set(current.map((d) => d.id));
        const fresh = more.filter((d) => !seen.has(d.id));
        return { ...prev, [stageId]: [...current, ...fresh] };
      });
    } finally {
      setLoadingMoreStages((prev) => {
        const next = new Set(prev);
        next.delete(stageId);
        return next;
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pipelineId]);

  // --- Etapa expandida -------------------------------------------------------
  const expandedDeals = expandedStageId ? (dealsByStage[expandedStageId] ?? EMPTY_DEALS) : EMPTY_DEALS;
  const openDealIndex = openDealId ? expandedDeals.findIndex((d) => d.id === openDealId) : -1;
  const expandedStageIndex = expandedStageId ? stages.findIndex((s) => s.id === expandedStageId) : -1;

  const goToStage = useCallback(
    (offset: -1 | 1) => {
      const target = stages[expandedStageIndex + offset];
      if (!target) return;
      animateKanbanLayout(
        () => {
          setExpandedStageId(target.id);
          setOpenDealId(null);
        },
        undefined,
        offset === 1 ? "next" : "prev",
      );
    },
    [stages, expandedStageIndex],
  );

  const stepOpenDeal = useCallback(
    (offset: -1 | 1) => {
      if (expandedDeals.length === 0) return;
      // Nada aberto (ou o aberto saiu da etapa): começa pela ponta da lista.
      const from = openDealIndex === -1 ? (offset === 1 ? -1 : expandedDeals.length) : openDealIndex;
      const target = expandedDeals[from + offset];
      if (target) openDealInPanel(target.id);
      // Chegando no fim do que já carregou, já pede o próximo lote.
      if (expandedStageId && offset === 1 && from + offset >= expandedDeals.length - 3) {
        const total = countByStage[expandedStageId] ?? expandedDeals.length;
        if (expandedDeals.length < total && !loadingMoreStages.has(expandedStageId)) handleLoadMore(expandedStageId);
      }
    },
    [expandedDeals, openDealIndex, openDealInPanel, expandedStageId, countByStage, loadingMoreStages, handleLoadMore],
  );

  // Teclado no modo expandido: ↑/↓ troca de negócio, Esc fecha o negócio e
  // depois a etapa. Nunca enquanto se digita ou com uma janela aberta por cima.
  useEffect(() => {
    if (!expandedStageId) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable='true'], [role='listbox'], [role='menu']")) return;
      if (document.querySelector("[aria-modal='true'], [data-card-menu]")) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        stepOpenDeal(e.key === "ArrowDown" ? 1 : -1);
      } else if (e.key === "Escape") {
        e.preventDefault();
        if (openDealId) closeDealPanel();
        else collapseStage();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [expandedStageId, openDealId, stepOpenDeal, collapseStage, closeDealPanel]);

  // Salvou algo no negócio aberto ao lado (etapa, valor, tarefa...): o cartão
  // na lista precisa refletir — e sair da coluna, se mudou de etapa.
  useEffect(() => {
    if (!expandedStageId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    function onChanged() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setBulkReloadToken((t) => t + 1), 700);
    }
    window.addEventListener(DATA_CHANGED_EVENT, onChanged);
    return () => {
      window.removeEventListener(DATA_CHANGED_EVENT, onChanged);
      if (timer) clearTimeout(timer);
    };
  }, [expandedStageId]);

  // Mede até o limite real do próprio painel. Usar window.innerHeight aqui
  // incluía áreas externas ao <main> (como a navegação mobile e seus
  // paddings), fazendo a última borda da coluna terminar fora da área útil.
  const rowRef = useRef<HTMLDivElement>(null);
  // Fileira de etapas: volta para a mesma rolagem horizontal (uma vez, ao
  // montar). Expandida, a fileira não rola — nada a guardar.
  const pendingRowScrollRef = useRef<number | null | undefined>(undefined);
  const rowScrollKey = `row:${pipelineId}`;
  useLayoutEffect(() => {
    if (!filtersReady || expandedStageId) return;
    const el = rowRef.current;
    if (!el) return;
    if (pendingRowScrollRef.current === undefined) pendingRowScrollRef.current = readSavedScroll(rowScrollKey);
    const target = pendingRowScrollRef.current;
    if (target != null) el.scrollLeft = target;
    pendingRowScrollRef.current = null;
  }, [filtersReady, expandedStageId, rowScrollKey]);
  const handleRowScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      if (expandedStageIdRef.current || pendingRowScrollRef.current !== null) return;
      saveScroll(rowScrollKey, e.currentTarget.scrollLeft);
    },
    [rowScrollKey],
  );
  const [rowHeight, setRowHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    function measure() {
      const top = el!.getBoundingClientRect().top;
      const containerBottom = el!.parentElement?.getBoundingClientRect().bottom ?? window.innerHeight;
      setRowHeight(Math.max(240, containerBottom - top - 4));
    }
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  /**
   * Traduz uma resposta de erro do mover pra algo que a pessoa entenda.
   *
   * O caso que motivou isto: logo depois de um deploy, o EasyPanel manda
   * tráfego pro container novo antes dele terminar de subir, e a resposta é
   * um "Not Found" CRU — 404 sem corpo JSON nenhum (comportamento conhecido,
   * ver o comentário do HEALTHCHECK no Dockerfile). Como toda rota nossa que
   * devolve 404 manda `{ error }` junto, corpo SEM `error` é sinal de que a
   * resposta nem veio da nossa API. Dizer "Não encontrado" nesse caso é
   * enganoso: parece que o negócio sumiu do banco, quando o que faltou foi o
   * servidor estar pronto — e a pessoa vai procurar um problema que não
   * existe no lugar de só tentar de novo.
   */
  function describeMoveFailure(
    res: Response,
    data: { error?: string; type?: ErrorType; details?: string },
    fallback: string,
  ): { message: string; type: ErrorType; details?: string } {
    if (!data.error) {
      return {
        message:
          "O servidor não respondeu como esperado — normalmente é o sistema terminando de subir depois de uma atualização. Espere alguns segundos e tente de novo.",
        type: "SERVER",
        details: `HTTP ${res.status}`,
      };
    }
    return {
      message: data.error ?? fallback,
      type: data.type ?? (res.status === 404 ? "NOT_FOUND" : res.status === 400 ? "VALIDATION" : "SERVER"),
      details: data.details,
    };
  }

  function handleDragStart(event: DragStartEvent) {
    const stageId = (event.active.data.current as { stageId?: string } | undefined)?.stageId;
    const deal = stageId ? dealsByStage[stageId]?.find((d) => d.id === event.active.id) : undefined;
    setActiveDeal(deal ?? null);
  }

  /**
   * Arrastar com vários marcados: move TODA a seleção pra etapa onde soltou,
   * venham os negócios de quantas colunas vierem.
   *
   * Passa pela rota em lote (uma requisição, ver POST /api/deals/bulk), não
   * por um PATCH por negócio como o arraste de um card só — a seleção pode
   * ter milhares de itens quando veio de "selecionar todos da etapa".
   *
   * A atualização otimista cobre só os negócios CARREGADOS na tela: a
   * seleção pode incluir ids que nem chegaram a ser renderizados (de novo,
   * "selecionar todos da etapa" traz ids do banco inteiro, ver
   * toggleSelectAllStage). Por isso a requisição manda `selectedIds` cheio,
   * a tela se antecipa com o que ela conhece, e no fim SEMPRE refaz a busca
   * — é o refetch que acerta contagem, soma e os cards que a tela nem tinha.
   */
  async function moveSelectionToStage(targetStageId: string) {
    const targetStage = stages.find((s) => s.id === targetStageId);
    if (!targetStage) return;

    const movingByStage: Record<string, Deal[]> = {};
    const movingDeals: Deal[] = [];
    for (const [stageId, stageDeals] of Object.entries(dealsByStage)) {
      if (stageId === targetStageId) continue;
      for (const d of stageDeals) {
        if (!selectedIds.has(d.id)) continue;
        (movingByStage[stageId] ??= []).push(d);
        movingDeals.push(d);
      }
    }

    trackUse("pipeline.massa.etapa");
    setMoveError(null);
    setSelectionNotice(null);
    setPending(true);

    // Otimista: tira das colunas de origem e joga no destino, pra o arraste
    // responder na hora em vez de esperar o servidor.
    if (movingDeals.length > 0) {
      const now = new Date();
      setDealsByStage((prev) => {
        const next = { ...prev };
        for (const [stageId, moved] of Object.entries(movingByStage)) {
          const movedIds = new Set(moved.map((d) => d.id));
          next[stageId] = (prev[stageId] ?? []).filter((d) => !movedIds.has(d.id));
        }
        next[targetStageId] = [
          ...movingDeals.map((d) => ({ ...d, stageId: targetStageId, stageEnteredAt: now })),
          ...(prev[targetStageId] ?? []),
        ];
        return next;
      });
    }

    try {
      const payload = { dealIds: Array.from(selectedIds), action: "move", stageId: targetStageId };
      const res = await fetch("/api/deals/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setMoveError(describeMoveFailure(res, data, "Não foi possível mover os negócios"));
        return;
      }

      const missingFields = sanitizeRequiredFields(data.missingFields);
      if (missingFields.length > 0) {
        setRequiredFieldsPrompt({
          dealIds: Array.from(selectedIds),
          targetStageId,
          missingFields,
          submitting: false,
        });
        return; // não limpa a seleção ainda, espera o usuário preencher
      }

      if (data.undo) pushUndoToast(data.undo);
      if (data.skipped > 0 && data.skippedReason) {
        // Não é erro: a etapa de destino pode exigir valor/tipo de crédito
        // que alguns negócios ainda não têm, e a pessoa precisa saber
        // quantos ficaram para trás em vez de achar que moveu tudo.
        setSelectionNotice(
          `${data.updated} movido${data.updated === 1 ? "" : "s"} · ${data.skipped} não: ${data.skippedReason}`,
        );
      } else {
        clearSelection();
      }
    } catch {
      setMoveError({ message: "Falha de conexão ao mover os negócios", type: "SERVER" });
    } finally {
      setPending(false);
      // Sempre — tanto no sucesso (acerta contagem/soma e o que não estava
      // carregado) quanto na falha (desfaz o otimista voltando à verdade do
      // banco, sem precisar reverter coluna por coluna na mão).
      setBulkReloadToken((t) => t + 1);
    }
  }

  const openCardMenu = useCallback((e: React.MouseEvent, stageId: string, deal: Deal) => {
    setCardMenu({ x: e.clientX, y: e.clientY, stageId, dealId: deal.id, dealName: deal.name });
    trackUse("pipeline.card.menu-botao-direito");
    dismissRightClickHint();
  }, [dismissRightClickHint]);

  /**
   * Fecha o menu ao clicar fora, ao rolar com a roda ou no Esc.
   *
   * Um "cobertor" `fixed inset-0` que captura o clique seria mais simples,
   * mas não serve aqui: as ações em massa abrem popovers e diálogos que o
   * React monta em PORTAL (fora desta árvore) — o cobertor engoliria o
   * primeiro clique dentro deles e fecharia o menu, desmontando o diálogo no
   * meio do caminho. Daí a checagem por `closest`, a mesma ideia que o
   * BulkActionPopover já usa pro <Select>.
   */
  useEffect(() => {
    if (!cardMenu) return;
    function onPointerDown(e: MouseEvent) {
      const target = e.target as HTMLElement;
      if (target.closest("[data-card-menu]")) return;
      if (target.closest('[role="listbox"]') || target.closest('[role="dialog"]')) return;
      setCardMenu(null);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setCardMenu(null);
    }
    // O menu é posicionado uma vez, em coordenadas da janela: se a coluna
    // rolar por baixo dele, ele deixaria de apontar pro card de origem.
    function onWheel() {
      setCardMenu(null);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("wheel", onWheel, { passive: true });
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("wheel", onWheel);
    };
  }, [cardMenu]);

  // Quem fecha o menu depois de uma ação em massa é o próprio `onClear` que
  // o DealBulkActions chama (ver onde ele é montado, lá embaixo) — não um
  // efeito observando a seleção esvaziar: setState dentro de efeito dispara
  // renderização em cascata (regra react-hooks/set-state-in-effect).

  /**
   * As MESMAS ações aparecem nos dois casos; isto decide só em quem elas
   * caem. Clicar num card NÃO marcado nunca pode disparar ação nos outros
   * 50 selecionados — ali o menu age só sobre o card de baixo do ponteiro.
   */
  const cardMenuIsBulk = !!cardMenu && selectionMode && selectedIds.size > 0 && selectedIds.has(cardMenu.dealId);

  async function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    setActiveDeal(null);
    if (!over) return;

    const dealId = active.id as string;
    const targetStageId = over.id as string;
    const previousStageId = (active.data.current as { stageId?: string } | undefined)?.stageId;
    if (!previousStageId) return;
    const deal = dealsByStage[previousStageId]?.find((d) => d.id === dealId);
    if (!deal) return;

    // Arrastar um card MARCADO leva a seleção inteira junto — inclusive os
    // que estão em OUTRAS colunas (pedido explícito: "mesmo que os negócios
    // selecionados não sejam da mesma etapa"). Por isso a guarda de "soltou
    // na mesma etapa de onde saiu" não vale aqui: o card arrastado pode já
    // estar no destino enquanto o resto da seleção não está.
    if (selectionMode && selectedIds.has(dealId) && selectedIds.size > 1) {
      await moveSelectionToStage(targetStageId);
      return;
    }

    if (previousStageId === targetStageId) return;

    // Depois das guardas: só conta arraste que de fato TROCA de etapa —
    // soltar o card na mesma coluna de onde saiu não é uso do recurso.
    trackUse("pipeline.card.arrastar");
    setMoveError(null);
    setDealsByStage((prev) => ({
      ...prev,
      [previousStageId]: (prev[previousStageId] ?? []).filter((d) => d.id !== dealId),
      [targetStageId]: [{ ...deal, stageId: targetStageId, stageEnteredAt: new Date() }, ...(prev[targetStageId] ?? [])],
    }));
    setCountByStage((prev) => ({
      ...prev,
      [previousStageId]: Math.max(0, (prev[previousStageId] ?? 1) - 1),
      [targetStageId]: (prev[targetStageId] ?? 0) + 1,
    }));
    setPending(true);

    const res = await fetch(`/api/deals/${dealId}/move`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stageId: targetStageId }),
    });

    setPending(false);

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setDealsByStage((prev) => ({
        ...prev,
        [targetStageId]: (prev[targetStageId] ?? []).filter((d) => d.id !== dealId),
        [previousStageId]: [{ ...deal, stageId: previousStageId }, ...(prev[previousStageId] ?? [])],
      }));
      setCountByStage((prev) => ({
        ...prev,
        [targetStageId]: Math.max(0, (prev[targetStageId] ?? 1) - 1),
        [previousStageId]: (prev[previousStageId] ?? 0) + 1,
      }));

      const missingFields = sanitizeRequiredFields(data.missingFields);
      if (data.type === "VALIDATION" && missingFields.length > 0) {
        setRequiredFieldsPrompt({
          dealIds: [dealId],
          targetStageId,
          missingFields,
          submitting: false,
        });
      } else {
        setMoveError(describeMoveFailure(res, data, "Não foi possível mover o negócio"));
      }
    } else {
      // Ctrl+Z (ver components/undo-provider.tsx) — o refresh que o undo
      // dispara é pego pelo useEffect logo acima (initialDealsByStage →
      // dealsByStage), então desfazer aqui reflete no board mesmo sem
      // este componente gerenciar isso na mão.
      pushUndoToast(data.undo);
    }
  }

  return (
    // min-h-0: sem isso, um item flex sem altura mínima explícita nunca
    // encolhe abaixo da altura do próprio conteúdo (o "chão" padrão é
    // min-height:auto). Sem overflow-hidden aqui de propósito — o FilterPopover
    // logo abaixo é `position:absolute` (não portal) e precisa poder flutuar
    // por cima do board; quem corta o conteúdo agora é a fileira de colunas
    // (rowRef, ver abaixo), com altura própria medida da janela, não este
    // container.
    // gap-1.5 (era gap-3) — mesmo pedido de "subir as etapas" de
    // pipeline-view.tsx: essa era outra fonte de espaço que eu não tinha
    // mexido ainda, o vão entre a fileira de busca/filtro e as colunas do
    // Kanban em si, que vive só aqui (arquivo separado).
    <div className="flex h-full min-h-0 flex-col gap-1.5">
      {/* justify-between com dois grupos (busca/filtros à esquerda,
          toolbarRight à direita) — não um "ml-auto" solto no toolbarRight,
          porque aí ele brigaria com o próprio flex-wrap do grupo da esquerda
          quando a tela aperta. toolbarRight vem de pipeline-view.tsx
          (Kanban/Lista + Importar/Histórico): pedido explícito pra ficar na
          MESMA fileira da busca, não numa linha própria acima dela. */}
      <div className="filters-bar flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-neutral-400 dark:text-neutral-500"
            strokeWidth={2}
          />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar negócio ou contato"
            className="field-input w-56 py-1.5 pl-8 text-sm"
          />
          {stagesLoading && (
            <Loader2 className="absolute top-1/2 right-2.5 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-neutral-400 dark:text-neutral-500" />
          )}
        </div>
        <FilterPopover active={hasFilters} onClear={clearFilters}>
          <div className="space-y-1">
            <label className="field-label">Responsável</label>
            <Select
              value={ownerFilter}
              onChange={setOwnerFilter}
              className="w-full py-1.5 text-sm"
              options={[
                { value: "", label: "Todos os responsáveis" },
                SPLIT_FILTER_OPTION,
                ...teamFilterOptions(teams),
                ...orderedMembers.map((m) => ({
                  value: m.id,
                  label: m.id === currentUserId ? "Eu" : m.active ? m.name : `${m.name} (inativo)`,
                })),
              ]}
            />
          </div>
          <div className="space-y-1">
            <label className="field-label">Status do consultor</label>
            <Select
              value={ownerStatusFilter}
              onChange={(v) => setOwnerStatusFilter(v as "" | "active" | "inactive")}
              className="w-full py-1.5 text-sm"
              options={[
                { value: "", label: "Ativos e inativos" },
                { value: "active", label: "Somente ativos" },
                { value: "inactive", label: "Somente inativos" },
              ]}
            />
          </div>
          {sourceOptions.length > 0 && (
            <div className="space-y-1">
              <label className="field-label">Origem</label>
              <Select
                value={sourceFilter}
                onChange={setSourceFilter}
                className="w-full py-1.5 text-sm"
                options={[
                  { value: "", label: "Todas as origens" },
                  ...sourceOptions.map((s) => ({ value: s, label: s })),
                ]}
              />
            </div>
          )}
          {jobTitleOptions.length > 0 && (
            <div className="space-y-1">
              <label className="field-label">Cargo</label>
              <Select
                value={jobTitleFilter}
                onChange={setJobTitleFilter}
                className="w-full py-1.5 text-sm"
                options={[
                  { value: "", label: "Todos os cargos" },
                  ...jobTitleOptions.map((j) => ({ value: j, label: j })),
                ]}
              />
            </div>
          )}
          <div className="space-y-1">
            <label className="field-label">Ordenar por</label>
            <Select
              value={sort}
              onChange={(v) => setSort(v as typeof sort)}
              className="w-full py-1.5 text-sm"
              options={[
                { value: "", label: "Padrão (entrou na etapa)" },
                { value: "value", label: "Valor (maior primeiro)" },
                { value: "urgency", label: "Urgência (tarefa)" },
                { value: "stale", label: "Parado há mais tempo" },
              ]}
            />
          </div>
          <button
            onClick={() => setNoValueOnly((v) => !v)}
            className={`inline-flex w-full items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors ${
              noValueOnly
                ? "border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-500/15 text-red-700 dark:text-red-300"
                : "border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-neutral-600 dark:text-neutral-400 hover:bg-neutral-50 dark:hover:bg-neutral-800"
            }`}
          >
            <AlertTriangle className="h-3.5 w-3.5" strokeWidth={2} />
            Sem valor
          </button>
        </FilterPopover>
        <PipelineQuickFilterNotice quickFilter={quickFilter} onClear={onToggleQuickFilter} />
        {/* Liga/desliga o modo seleção — pedido explícito ("um botão de
            selecionar que o consultor clica e abre a caixa de seleção de
            cada negócio"). Desligar limpa a seleção junto, pra não deixar
            negócio marcado de forma invisível, esperando pra ser atingido
            por uma ação depois. */}
        <button
          type="button"
          onClick={() => {
            if (selectionMode) {
              exitSelectionMode();
              return;
            }
            trackUse("pipeline.selecao.abrir");
            setSelectionMode(true);
          }}
          aria-pressed={selectionMode}
          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
            selectionMode
              ? "border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900"
              : "border-neutral-300 bg-white text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800"
          }`}
        >
          <MousePointerClick className="h-3.5 w-3.5" strokeWidth={2} />
          {selectionMode ? "Sair da seleção" : "Selecionar"}
        </button>
        </div>
        {toolbarRight}
      </div>

      {selectionMode && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {selectedIds.size > 0 ? (
            // As ações vivem no menu (ver cardMenu abaixo), uma embaixo da
            // outra: abre pelo botão "Ações" ou pelo botão direito num card
            // marcado. O botão existe porque no celular/tablet não há botão
            // direito.
            <div className="animate-pop-in flex flex-wrap items-center gap-2 rounded-md border border-neutral-200 bg-neutral-50/80 px-2.5 py-1.5 text-xs dark:border-neutral-800 dark:bg-neutral-800/40">
              <span className="font-medium text-neutral-700 dark:text-neutral-300">
                {selectedIds.size} selecionado{selectedIds.size === 1 ? "" : "s"}
              </span>
              <button
                type="button"
                data-card-menu=""
                aria-haspopup="menu"
                aria-expanded={!!cardMenu}
                onClick={(e) => {
                  if (cardMenu) return setCardMenu(null);
                  const rect = e.currentTarget.getBoundingClientRect();
                  const dealId = selectedIds.values().next().value as string;
                  setCardMenu({ x: rect.left, y: rect.bottom + 4, stageId: "", dealId, dealName: "" });
                }}
                className="btn-primary btn-sm coarse:min-h-10 coarse:px-5"
              >
                Ações
                <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} />
              </button>
              <button type="button" onClick={clearSelection} aria-label="Limpar seleção" className="icon-btn h-6 w-6 coarse:h-10 coarse:w-10">
                <X className="h-3 w-3" strokeWidth={2} />
              </button>
            </div>
          ) : (
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              <span className="coarse:hidden">
                Marque os negócios pelas caixinhas. Segure <kbd className="rounded border border-neutral-300 px-1 font-sans dark:border-neutral-700">Shift</kbd> pra
                marcar um intervalo, ou use a caixinha do topo da coluna pra pegar a etapa inteira. Depois, arraste
                qualquer marcado pra mover todos de uma vez — mesmo vindo de etapas diferentes.
              </span>
              <span className="hidden coarse:inline">
                Toque nos negócios para marcar (a caixinha do topo da coluna marca a etapa inteira). Depois toque em
                “Ações”.
              </span>
            </p>
          )}
          {selectionNotice && <p className="text-xs text-amber-600 dark:text-amber-400">{selectionNotice}</p>}
        </div>
      )}

      {moveError && (
        <ErrorDialog
          message={moveError.message}
          type={moveError.type}
          details={moveError.details}
          onClose={() => setMoveError(null)}
        />
      )}

      {requiredFieldsPrompt && (
        <CompleteRequiredFieldsDialog
          isOpen={true}
          onClose={() => setRequiredFieldsPrompt(null)}
          missingFields={requiredFieldsPrompt.missingFields}
          stageName={stages.find((s) => s.id === requiredFieldsPrompt.targetStageId)?.name ?? "Destino"}
          leadSources={leadSources}
          jobTitles={jobTitles}
          creditTypes={creditTypes}
          deals={requiredFieldsPrompt.dealIds.map((id) => {
            for (const stageDeals of Object.values(dealsByStage)) {
              const deal = stageDeals.find((d) => d.id === id);
              if (deal) return { id: deal.id, name: deal.name, contactName: deal.contact.name, contactInitials: deal.contact.name.charAt(0) };
            }
            return { id, name: "Negócio", contactName: "Contato", contactInitials: "" };
          })}
          onSubmit={async (values) => {
            const { dealIds, targetStageId } = requiredFieldsPrompt;
            setRequiredFieldsPrompt({ ...requiredFieldsPrompt, submitting: true });
            
            try {
              if (dealIds.length === 1) {
                const dealId = dealIds[0];
                
                const res = await fetch(`/api/deals/${dealId}/move`, {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ stageId: targetStageId, ...values }),
                });
                const data = await res.json().catch(() => ({}));
                
                if (res.ok) {
                  setBulkReloadToken((t) => t + 1);
                  if (data.undo) pushUndoToast(data.undo);
                  setRequiredFieldsPrompt(null);
                } else {
                  setRequiredFieldsPrompt(null);
                  setMoveError(describeMoveFailure(res, data, "Não foi possível mover o negócio"));
                }
              } else {
                const res = await fetch("/api/deals/bulk", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ dealIds, action: "move", stageId: targetStageId, ...values }),
                });
                const data = await res.json().catch(() => ({}));
                
                if (res.ok) {
                  setBulkReloadToken((t) => t + 1);
                  clearSelection();
                  if (data.undo) pushUndoToast(data.undo);
                  setRequiredFieldsPrompt(null);
                } else {
                  setRequiredFieldsPrompt(null);
                  setMoveError(describeMoveFailure(res, data, "Não foi possível mover os negócios"));
                }
              }
            } catch {
              setRequiredFieldsPrompt(null);
              setMoveError({ message: "Falha de conexão", type: "SERVER" });
            }
          }}
          submitting={requiredFieldsPrompt.submitting}
        />
      )}

      <DndContext
        id="kanban-board"
        sensors={sensors}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
      >
        <div
          ref={rowRef}
          // flex: "0 0 auto" trava a altura no valor medido (rowHeight) —
          // sem isso, a classe flex-1 (flex-basis:0%, grow:1) ainda manda no
          // tamanho de verdade e o height inline vira só sugestão, ignorada
          // pelo algoritmo de flex-grow. Só troca depois de medir (1ª
          // pintura já mede antes de exibir, useLayoutEffect); antes disso
          // continua flex-1 como fallback.
          style={rowHeight != null ? { height: rowHeight, flex: "0 0 auto" } : undefined}
          onScroll={handleRowScroll}
          className="scrollbar-thin flex min-h-0 flex-1 gap-4 overflow-x-auto pb-4"
        >
          {!filtersReady ? (
            // Ainda esperando a 1ª busca pós-restauração do localStorage (ver
            // filtersReady acima) — evita piscar initialDealsByStage (sem o
            // filtro salvo) antes de trocar pro board filtrado de verdade.
            <div className="flex w-full items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-neutral-300 dark:text-neutral-700" />
            </div>
          ) : expandedStageId ? (
            // Etapa expandida: só ela, larga, com o negócio aberto ao lado.
            (() => {
              const stage = stages[expandedStageIndex];
              const prevStage = stages[expandedStageIndex - 1] ?? null;
              const nextStage = stages[expandedStageIndex + 1] ?? null;
              const total = countByStage[stage.id] ?? expandedDeals.length;
              return (
                <>
                  {prevStage && (
                    <StageSpine
                      key={prevStage.id}
                      stage={prevStage}
                      total={countByStage[prevStage.id] ?? 0}
                      side="prev"
                      onClick={() => goToStage(-1)}
                    />
                  )}
                  <StageColumn
                    key={stage.id}
                    stage={stage}
                    deals={expandedDeals}
                    total={total}
                    sumValue={sumByStage[stage.id] ?? 0}
                    withTaskCount={withTaskByStage[stage.id] ?? 0}
                    loadingMore={loadingMoreStages.has(stage.id)}
                    onLoadMore={handleLoadMore}
                    disabled={pending}
                    activeDealId={activeDeal?.id ?? null}
                    selectionMode={selectionMode}
                    selectedIds={selectedIds}
                    onToggleSelect={toggleSelect}
                    onToggleSelectAll={toggleSelectAllStage}
                    onCardContextMenu={openCardMenu}
                    selectingAll={selectingAllStage === stage.id}
                    expanded
                    onToggleExpand={collapseStage}
                    openedDealId={openDealId}
                    onOpenDeal={openDealInPanel}
                    prevStageName={prevStage?.name ?? null}
                    nextStageName={nextStage?.name ?? null}
                    onGoToStage={goToStage}
                  />
                  {nextStage && (
                    <StageSpine
                      key={nextStage.id}
                      stage={nextStage}
                      total={countByStage[nextStage.id] ?? 0}
                      side="next"
                      onClick={() => goToStage(1)}
                    />
                  )}
                  {openDealId ? (
                    <DealPanel
                      dealId={openDealId}
                      position={openDealIndex >= 0 ? { index: openDealIndex, total } : null}
                      onPrev={openDealIndex > 0 ? () => stepOpenDeal(-1) : null}
                      onNext={openDealIndex >= 0 && openDealIndex < total - 1 ? () => stepOpenDeal(1) : null}
                      onClose={closeDealPanel}
                      style={DEAL_AREA_STYLE}
                    />
                  ) : (
                    <div
                      style={DEAL_AREA_STYLE}
                      className="kanban-fallback-enter flex min-w-0 flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-neutral-200 px-6 text-center dark:border-neutral-800">
                      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-light ring-1 ring-brand/10 dark:ring-brand/15">
                        <PanelRightOpen className="h-5 w-5 text-brand" strokeWidth={1.75} />
                      </div>
                      <p className="mt-3 text-sm font-medium text-neutral-700 dark:text-neutral-300">Escolha um negócio da lista</p>
                      <p className="mt-1 max-w-xs text-sm text-neutral-500 dark:text-neutral-400">
                        Ele abre aqui ao lado, com tudo: atividades, tarefas, dados e conversa.
                      </p>
                      <p className="mt-4 flex items-center gap-1.5 text-xs text-neutral-400 dark:text-neutral-500">
                        <kbd className="rounded border border-neutral-300 px-1.5 py-0.5 font-sans dark:border-neutral-700">↑</kbd>
                        <kbd className="rounded border border-neutral-300 px-1.5 py-0.5 font-sans dark:border-neutral-700">↓</kbd>
                        navegam pela lista ·
                        <kbd className="rounded border border-neutral-300 px-1.5 py-0.5 font-sans dark:border-neutral-700">Esc</kbd>
                        volta ao funil
                      </p>
                    </div>
                  )}
                </>
              );
            })()
          ) : (
            stages.map((stage) => (
              <StageColumn
                key={stage.id}
                stage={stage}
                deals={dealsByStage[stage.id] ?? EMPTY_DEALS}
                total={countByStage[stage.id] ?? dealsByStage[stage.id]?.length ?? 0}
                sumValue={sumByStage[stage.id] ?? 0}
                withTaskCount={withTaskByStage[stage.id] ?? 0}
                loadingMore={loadingMoreStages.has(stage.id)}
                onLoadMore={handleLoadMore}
                disabled={pending}
                activeDealId={activeDeal?.id ?? null}
                selectionMode={selectionMode}
                selectedIds={selectedIds}
                onToggleSelect={toggleSelect}
                onToggleSelectAll={toggleSelectAllStage}
                onCardContextMenu={openCardMenu}
                selectingAll={selectingAllStage === stage.id}
                onToggleExpand={expandStage}
              />
            ))
          )}
        </div>
        <DragOverlay>
          {activeDeal ? (
            <div className="relative">
              <DealCard
                deal={activeDeal}
                overlay
                // Nome vindo de `stages` (o exibido), não o do banco em `activeDeal.stage`.
                blackNovember={isBlackNovemberStageName(stages.find((s) => s.id === activeDeal.stageId)?.name ?? "")}
              />
              {/* Arrastando um cartão marcado: diz QUANTOS vão junto. Sem
                  isso, arrastar 19 negócios parece arrastar 1 — e a pessoa
                  só descobre o que aconteceu depois de soltar. */}
              {selectionMode && selectedIds.has(activeDeal.id) && selectedIds.size > 1 && (
                <span className="absolute -top-2 -right-2 rounded-full bg-neutral-900 px-2 py-0.5 text-xs font-semibold text-white shadow-lg dark:bg-white dark:text-neutral-900">
                  {selectedIds.size} negócios
                </span>
              )}
            </div>
          ) : null}
        </DragOverlay>
      </DndContext>

      {/* Dica "Novidade" do menu do botão direito — ver showRightClickHint
          acima. Canto inferior esquerdo: o direito já é do FAB mobile e da
          Central de ajuda (ver respectivos comentários). Some sozinha ao
          abrir o menu de verdade; "X" marca como vista pra sempre. */}
      {showRightClickHint && !cardMenu && (
        // Centralizada na tela, com fundo escurecido que NÃO captura cliques
        // (pointer-events-none): a pessoa pode clicar com o botão direito num
        // negócio logo atrás, e é isso que faz a dica sumir.
        <div className="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4">
          <div
            role="status"
            className="surface-glass-panel pointer-events-auto relative w-full max-w-sm rounded-2xl p-6 text-center shadow-2xl ring-1 ring-black/5 dark:ring-white/10"
            style={{ animation: "panel-pop-in 380ms var(--ease-spring)" }}
          >
            <button
              type="button"
              onClick={dismissRightClickHint}
              className="icon-btn absolute right-2 top-2 !p-1 text-neutral-400 hover:text-neutral-600 dark:hover:text-neutral-200"
              title="Entendi, não mostrar de novo"
              aria-label="Fechar dica"
            >
              <X className="h-4 w-4" strokeWidth={2.2} />
            </button>
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-brand/10 text-brand dark:bg-brand/20 dark:text-brand-200">
              {/* Mouse clicando o botão DIREITO, em loop (ver .rc-hint-* em globals.css). */}
              <svg viewBox="0 0 32 40" className="h-11 w-9 overflow-visible" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
                <rect x="4" y="2" width="24" height="36" rx="12" />
                <line x1="16" y1="2" x2="16" y2="16" />
                <path d="M4 16h24" />
                <path d="M16 2h0a12 12 0 0 1 12 12v2H16z" className="rc-hint-button" stroke="none" />
                <circle cx="23" cy="9" r="5" className="rc-hint-ripple" strokeWidth="1.4" />
              </svg>
            </div>
            <p className="mt-3 text-[11px] font-medium uppercase tracking-wide text-brand">Novidade</p>
            <p className="mt-1 text-lg font-semibold text-neutral-900 dark:text-neutral-100">Clique com o botão direito num negócio</p>
            <p className="mt-1.5 text-sm text-neutral-500 dark:text-neutral-400">
              Abre um menu de ações rápidas: mudar de etapa, arquivar, enviar mensagem e mais — sem precisar entrar no negócio.
            </p>
            <p className="mt-3 text-sm font-medium text-neutral-800 dark:text-neutral-200">Experimente agora em qualquer negócio!</p>
            <button type="button" onClick={dismissRightClickHint} className="btn-secondary mt-4 w-full justify-center">
              Entendi
            </button>
          </div>
        </div>
      )}

      {cardMenu && (
        <div
          data-card-menu=""
          role="menu"
          aria-label={cardMenuIsBulk ? "Ações dos negócios selecionados" : `Ações do negócio ${cardMenu.dealName}`}
          // Presa à janela e empurrada pra dentro dela quando o clique é
          // perto da borda direita/de baixo (altura estimada do menu cheio —
          // é o mesmo nos dois casos desde que um card sozinho passou a
          // oferecer todas as ações).
          style={{
            left: Math.min(cardMenu.x, Math.max(8, window.innerWidth - 248)),
            top: Math.min(cardMenu.y, Math.max(8, window.innerHeight - 360)),
          }}
          className="animate-pop-in fixed z-50 min-w-[232px] rounded-md border border-neutral-200 bg-white py-1 text-sm shadow-lg dark:border-neutral-700 dark:bg-neutral-900 coarse:top-auto! coarse:right-2! coarse:bottom-20! coarse:left-2! coarse:max-h-[70dvh] coarse:overflow-y-auto coarse:overscroll-contain coarse:rounded-xl coarse:shadow-2xl coarse:sm:right-auto! coarse:sm:left-1/2! coarse:sm:w-96 coarse:sm:-ml-48 coarse:lg:bottom-4!"
        >
          {/* "Abrir negócio" só quando o menu mira UM negócio — com vários
              marcados não existe "o" negócio pra abrir. */}
          {!cardMenuIsBulk && (
            <>
              <Link
                href={`/negocios/${cardMenu.dealId}`}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-neutral-700 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800"
                onClick={(e) => {
                  // Com a etapa expandida, abre ao lado em vez de trocar de tela.
                  if (expandedStageId && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
                    e.preventDefault();
                    openDealInPanel(cardMenu.dealId);
                  }
                  setCardMenu(null);
                }}
              >
                <ExternalLink className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                Abrir negócio
              </Link>
              <div className="my-1 border-t border-neutral-200 dark:border-neutral-800" />
            </>
          )}

          {/* MESMO componente da barra da Lista, só desenhado na vertical
              (ver layout="menu" em components/deal-bulk-actions.tsx) — nada
              de uma segunda cópia das regras de ação em massa.
              Sem ternário entre "um card" e "vários": as ações são as mesmas,
              muda só EM QUEM elas caem — nos marcados, se o card clicado faz
              parte da seleção; senão, só no card clicado (igual ao Windows,
              onde o botão direito fora da seleção age sobre o item de baixo
              do ponteiro). */}
          <DealBulkActions
            layout="menu"
            canArchive
            menuTitle={cardMenuIsBulk ? undefined : cardMenu.dealName}
            showClear={cardMenuIsBulk}
            selectedIds={cardMenuIsBulk ? Array.from(selectedIds) : [cardMenu.dealId]}
            pipelineId={pipelineId}
            pipelines={pipelines}
            stages={stages}
            members={members}
            lossReasons={lossReasons}
            leadSources={sourceOptions.map((label) => ({ label }))}
            canBulkMessage={canBulkMessage}
            onClear={() => {
              if (cardMenuIsBulk) clearSelection();
              setCardMenu(null);
            }}
            onApplied={() => {
              // Busca completa: uma ação pode ter tirado negócio da coluna
              // (mudou de etapa/funil) ou do funil inteiro (ganho/perdido
              // saem do Kanban, que só mostra OPEN) — não dá pra corrigir
              // isso otimisticamente card a card.
              setBulkReloadToken((t) => t + 1);
            }}
          />
        </div>
      )}
    </div>
  );
}

// Altura estimada de um DealCard renderizado + o espaço entre cartões
// (CARD_GAP, ver uso abaixo — trocado por padding-bottom já que os cartões
// agora são posicionados de forma absoluta) — os cartões têm conteúdo
// compacto e sempre a mesma estrutura de linhas (nome+avatar, contato+
// crédito, faixa de tarefa, valor+dias), então a altura real varia muito
// pouco e uma estimativa fixa é suficiente pra virtualizar sem precisar medir
// cada um. Base subiu de 108→132 (redesign trocou a fileira de ícones de
// tarefa por uma faixa com borda+padding, mais alta) — o valor antigo deixava
// o espaçamento real MENOR que o CARD_GAP configurado (cartões quase
// encostando um no outro, cada slot só cabia o próprio conteúdo sem sobrar
// nada pro respiro), já que a posição de cada cartão é calculada por slot
// fixo (i * ROW_HEIGHT), não pela altura de verdade do cartão anterior.
const CARD_GAP = 28;
const ROW_HEIGHT = 132 + CARD_GAP;
// Linhas extras montadas acima/abaixo da área visível — sem essa margem, um
// scroll rápido mostraria um instante de coluna vazia antes do próximo lote
// de cartões terminar de montar.
const OVERSCAN = 6;
// A que distância (em px) do fim do conteúdo já carregado disparar a busca
// do próximo lote — sem botão de "carregar mais": ao chegar perto do fim de
// uma coluna rolando, o próximo lote já é buscado sozinho, silenciosamente,
// antes mesmo do usuário perceber que tinha um limite ali. ~3 cartões de
// antecedência é suficiente pra cobrir o tempo do fetch antes de sobrar tela
// vazia embaixo.
const LOAD_MORE_THRESHOLD_PX = ROW_HEIGHT * 3;

/**
 * Fatia fina da etapa anterior/seguinte, ao lado da etapa expandida — pedido
 * explícito: ver um pedaço da etapa vizinha (nome + quantos negócios) sem
 * precisar voltar ao funil, e poder clicar nela pra expandir aquela etapa
 * (mesmo destino do botão `<`/`>` do cabeçalho da coluna, ver onGoToStage em
 * StageColumn — essa fatia é só uma 2ª forma, maior e sempre visível, de
 * chegar no mesmo lugar). Puramente decorativa: nunca recebe cartão arrastado
 * (sem useDroppable) nem lista negócios, só o nome e a contagem da etapa.
 */
const StageSpine = memo(function StageSpine({
  stage,
  total,
  side,
  onClick,
}: {
  stage: Stage;
  total: number;
  side: "prev" | "next";
  onClick: () => void;
}) {
  const blackNovember = isBlackNovemberStageName(stage.name);
  return (
    <button
      type="button"
      onClick={onClick}
      title={`${side === "prev" ? "Etapa anterior" : "Próxima etapa"}: ${stage.name} (${total})`}
      aria-label={`Expandir a etapa ${stage.name}`}
      className={`group/spine flex w-11 shrink-0 flex-col items-center gap-2 rounded-lg border py-3 transition-colors ${
        blackNovember
          ? "border-violet-200 bg-violet-50/60 hover:bg-violet-100/80 dark:border-violet-500/25 dark:bg-[#16151b] dark:hover:bg-[#201d28]"
          : "border-neutral-200 bg-neutral-100/40 hover:bg-neutral-100 dark:border-neutral-800 dark:bg-neutral-800/30 dark:hover:bg-neutral-800/60"
      }`}
    >
      {side === "prev" ? (
        <ChevronLeft
          className="h-3.5 w-3.5 shrink-0 text-neutral-400 transition-transform duration-200 group-hover/spine:-translate-x-0.5 dark:text-neutral-500"
          strokeWidth={2}
        />
      ) : (
        <ChevronRight
          className="h-3.5 w-3.5 shrink-0 text-neutral-400 transition-transform duration-200 group-hover/spine:translate-x-0.5 dark:text-neutral-500"
          strokeWidth={2}
        />
      )}
      <span
        className="h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: stage.color ?? "#999" }}
      />
      <span
        className={`min-h-0 flex-1 truncate text-[11px] font-semibold tracking-wide uppercase ${
          blackNovember ? "text-violet-700 dark:text-violet-300" : "text-neutral-500 dark:text-neutral-400"
        }`}
        style={{ writingMode: "vertical-rl", textOrientation: "mixed" }}
        title={stage.name}
      >
        {stage.name}
      </span>
      <span
        className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${
          blackNovember
            ? "bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300"
            : "bg-neutral-200/70 text-neutral-500 dark:bg-neutral-800/70 dark:text-neutral-400"
        }`}
      >
        {total}
      </span>
    </button>
  );
});

// memo: cada arrasto muda `activeDeal`/`pending` no componente pai — sem
// isso, TODAS as colunas re-renderizavam a cada movimento do mouse durante o
// drag, mesmo as que não têm nenhum negócio envolvido (o `deals` de cada
// coluna só muda identidade quando o fetch dessa etapa termina ou um negócio
// é criado/movido de/pra ela — ver KanbanBoard acima). `onLoadMore` tem
// identidade estável (useCallback com deps vazias) de propósito, senão
// derrubaria esse memo a cada tecla digitada num filtro.
const StageColumn = memo(function StageColumn({
  stage,
  deals,
  total,
  sumValue,
  withTaskCount,
  loadingMore,
  onLoadMore,
  disabled,
  activeDealId,
  selectionMode,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  onCardContextMenu,
  selectingAll,
  expanded = false,
  onToggleExpand,
  openedDealId = null,
  onOpenDeal,
  prevStageName = null,
  nextStageName = null,
  onGoToStage,
}: {
  stage: Stage;
  deals: Deal[];
  total: number;
  /** Soma de valor OPEN de TODA a etapa (banco) — não só os cards carregados. */
  sumValue: number;
  /** Quantos negócios da etapa têm ao menos uma tarefa pendente — "saúde da etapa". */
  withTaskCount: number;
  loadingMore: boolean;
  onLoadMore: (stageId: string) => void;
  disabled: boolean;
  activeDealId: string | null;
  selectionMode: boolean;
  /** Set inteiro (não só os desta coluna): comparar `has(id)` é O(1), e passar um Set já pronto evita recortar/alocar uma cópia por coluna a cada render. */
  selectedIds: Set<string>;
  onToggleSelect: (stageId: string, dealId: string, shiftKey: boolean) => void;
  onToggleSelectAll: (stageId: string) => void;
  /** Botão direito num card (o menu é desenhado pelo KanbanBoard). Identidade estável, senão derruba o memo() desta coluna. */
  onCardContextMenu: (e: React.MouseEvent, stageId: string, deal: Deal) => void;
  selectingAll: boolean;
  /** Etapa aberta em tela cheia (lista + negócio ao lado). */
  expanded?: boolean;
  /** Fechada: expande esta etapa. Expandida: volta ao funil. Identidade estável (memo). */
  onToggleExpand?: (stageId: string) => void;
  /** Negócio aberto no painel ao lado — destacado na lista. */
  openedDealId?: string | null;
  /** Expandida: clicar no cartão abre o negócio ao lado em vez de trocar de tela. */
  onOpenDeal?: (dealId: string) => void;
  prevStageName?: string | null;
  nextStageName?: string | null;
  onGoToStage?: (offset: -1 | 1) => void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: stage.id, disabled });
  const hasMore = deals.length < total;
  const blackNovember = isBlackNovemberStageName(stage.name);
  // Saúde da etapa: % de negócios com tarefa pendente — verde ≥60%, âmbar
  // ≥30%, vermelho abaixo disso (ver new-design-for-claude/README.md).
  const healthPct = total > 0 ? Math.round((withTaskCount / total) * 100) : null;
  const healthColor = healthPct === null ? "" : healthPct >= 60 ? "bg-emerald-500" : healthPct >= 30 ? "bg-amber-500" : "bg-red-500";

  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  // Chute inicial generoso (em vez de 0) pra já mostrar um lote de cartões no
  // primeiro render, sem esperar o ResizeObserver medir a coluna de verdade —
  // ele corrige o valor logo em seguida, o chute só evita uma coluna vazia
  // por um instante.
  const [viewportHeight, setViewportHeight] = useState(640);

  // useLayoutEffect (não useEffect): mede antes do navegador pintar, senão a
  // 1ª pintura usa o chute de 640px e pode mostrar cartão a mais/a menos por
  // um frame até o valor real chegar.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    setViewportHeight(el.clientHeight);
    const observer = new ResizeObserver(() => setViewportHeight(el.clientHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // rAF em vez de atualizar o state a cada evento de scroll direto — um
  // scroll rápido dispara dezenas de eventos por segundo, e sem isso cada um
  // vira um re-render da coluna inteira + todo cartão visível. Coalescendo
  // pro próximo frame, no máximo 1 re-render por frame pintado.
  const scrollRaf = useRef<number | null>(null);

  // Trava local pra não disparar o mesmo "carregar mais" várias vezes
  // seguidas enquanto a busca ainda está em voo (o prop `loadingMore` só
  // reflete isso um render depois, tempo suficiente pra vários eventos de
  // scroll passarem pelo threshold antes dele virar `true`). Destrava assim
  // que um lote novo realmente chega (deals.length muda).
  const loadMoreRequestedRef = useRef(false);
  useEffect(() => {
    loadMoreRequestedRef.current = false;
  }, [deals.length]);

  // Rolagem lembrada da coluna (ver readSavedScroll). Se a pessoa tinha ido
  // além do que carrega de início, a coluna vai buscando os lotes seguintes
  // (o próprio "carregar mais" do scroll) até chegar lá.
  // undefined = ainda não leu o que estava guardado; null = nada a restaurar.
  const restoreTargetRef = useRef<number | null | undefined>(undefined);
  useLayoutEffect(() => {
    if (restoreTargetRef.current === undefined) restoreTargetRef.current = readSavedScroll(stage.id);
    const target = restoreTargetRef.current;
    const el = scrollRef.current;
    if (target == null || !el) return;
    el.scrollTop = target;
    setScrollTop(el.scrollTop);
    if (el.scrollTop >= target - 4 || !hasMore) restoreTargetRef.current = null;
  }, [deals.length, hasMore, stage.id]);
  // Mexeu na coluna enquanto ela voltava sozinha: a pessoa manda, para de restaurar.
  const cancelRestore = useCallback(() => {
    restoreTargetRef.current = null;
  }, []);

  const handleScroll = useCallback(
    (e: React.UIEvent<HTMLDivElement>) => {
      const el = e.currentTarget;
      const top = el.scrollTop;
      if (scrollRaf.current != null) cancelAnimationFrame(scrollRaf.current);
      scrollRaf.current = requestAnimationFrame(() => {
        setScrollTop(top);
        // Durante a volta automática as posições intermediárias não contam.
        if (restoreTargetRef.current == null) saveScroll(stage.id, top);
      });

      if (hasMore && !loadingMore && !loadMoreRequestedRef.current) {
        const distanceToBottom = el.scrollHeight - (top + el.clientHeight);
        if (distanceToBottom < LOAD_MORE_THRESHOLD_PX) {
          loadMoreRequestedRef.current = true;
          onLoadMore(stage.id);
        }
      }
    },
    [hasMore, loadingMore, onLoadMore, stage.id],
  );
  useLayoutEffect(() => {
    return () => {
      if (scrollRaf.current != null) cancelAnimationFrame(scrollRaf.current);
    };
  }, []);

  // A carga inicial busca no máximo KANBAN_INITIAL_CAP negócios NO TOTAL
  // (não por etapa, ver comentário em page.tsx) e agrupa por etapa depois —
  // numa etapa com poucos/nenhum desses primeiros N, essa coluna monta com 0
  // (ou poucos) cartões, mesmo `total` mostrando centenas/milhares no
  // cabeçalho. handleScroll acima só busca mais quando o usuário ROLA perto
  // do fim — mas uma coluna vazia/quase vazia não tem o que rolar, então
  // esse gatilho nunca disparava e a coluna ficava presa em "Nenhum negócio"
  // pra sempre. Este efeito cobre exatamente esse caso: sempre que o
  // conteúdo carregado não enche (nem ultrapassa) a área visível — ou seja,
  // fisicamente não dá pra rolar até o threshold — e ainda tem mais pra
  // buscar, pede o próximo lote sozinho, sem esperar um scroll que nunca ia
  // acontecer. Mesma conta de handleScroll, só calculada como se já
  // estivesse com scrollTop=0 (distanceToBottom = scrollHeight - viewportHeight).
  useEffect(() => {
    if (!hasMore || loadingMore || loadMoreRequestedRef.current) return;
    const el = scrollRef.current;
    if (!el) return;
    if (el.scrollHeight <= viewportHeight + LOAD_MORE_THRESHOLD_PX) {
      loadMoreRequestedRef.current = true;
      onLoadMore(stage.id);
    }
  }, [hasMore, loadingMore, onLoadMore, stage.id, deals.length, viewportHeight]);

  // Negócio aberto ao lado (setas ↑/↓ inclusive) sempre visível na lista.
  useEffect(() => {
    if (!expanded || !openedDealId) return;
    const el = scrollRef.current;
    const index = deals.findIndex((d) => d.id === openedDealId);
    if (!el || index === -1) return;
    const top = index * ROW_HEIGHT;
    const bottom = top + ROW_HEIGHT - CARD_GAP;
    if (top < el.scrollTop) el.scrollTo({ top: Math.max(0, top - 8), behavior: "smooth" });
    else if (bottom > el.scrollTop + el.clientHeight) el.scrollTo({ top: bottom - el.clientHeight + 12, behavior: "smooth" });
  }, [expanded, openedDealId, deals]);

  // Só monta no DOM os cartões (com listener de drag, avatar etc.) que estão
  // dentro ou perto da área visível da coluna — sem isso, uma etapa com
  // milhares de negócios montava todos de uma vez, mesmo os que nunca
  // aparecem na tela sem rolar, travando o scroll e gastando memória à toa.
  const rawStartIndex = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const rawEndIndex = Math.min(deals.length, Math.ceil((scrollTop + viewportHeight) / ROW_HEIGHT) + OVERSCAN);
  // O dnd-kit rola automaticamente a coluna quando se arrasta um cartão perto
  // da borda (autoScroll, ligado por padrão) — sem isso, o próprio cartão
  // sendo arrastado podia sair da janela virtualizada e desmontar no meio do
  // arrasto. Alarga a janela (nunca encolhe) pra sempre incluir o índice dele.
  const activeIndex = activeDealId ? deals.findIndex((d) => d.id === activeDealId) : -1;
  const startIndex = activeIndex >= 0 ? Math.min(rawStartIndex, activeIndex) : rawStartIndex;
  const endIndex = activeIndex >= 0 ? Math.max(rawEndIndex, activeIndex + 1) : rawEndIndex;
  const visibleDeals = deals.slice(startIndex, endIndex);

  return (
    <div
      ref={setNodeRef}
      data-stage-column={stage.id}
      data-expanded={expanded ? "true" : undefined}
      style={expanded ? FOCUS_STAGE_STYLE : undefined}
      className={`relative isolate flex min-h-0 shrink-0 flex-col overflow-hidden rounded-lg border transition-colors ${
        expanded ? "kanban-fallback-enter w-72 lg:w-[300px] xl:w-[340px]" : "w-64"
      } ${
        blackNovember
          ? isOver
            ? "border-violet-500 bg-violet-100/80 ring-1 ring-violet-500 dark:border-violet-400/80 dark:bg-[#201d28] dark:ring-violet-400/70"
            : "border-violet-200 bg-violet-50/75 dark:border-violet-500/30 dark:bg-[#16151b]"
          : isOver
            ? "border-neutral-900 bg-neutral-100 ring-1 ring-neutral-900 dark:border-white dark:bg-neutral-800 dark:ring-white"
            : "border-neutral-200 bg-neutral-100/50 dark:border-neutral-800 dark:bg-neutral-800/40"
      }`}
    >
      {blackNovember && <div className="pipeline-black-november-reflection pointer-events-none absolute inset-x-[-18%] top-0 z-0 h-[26%]" aria-hidden="true" />}
      <div className={`relative z-10 flex shrink-0 items-center gap-2 py-2.5 ${expanded ? "pr-2 pl-1.5" : "pr-2 pl-3"}`}>
        {expanded && onGoToStage && (
          <button
            type="button"
            onClick={() => onGoToStage(-1)}
            disabled={!prevStageName}
            className="icon-btn h-6 w-6 shrink-0 !p-0 disabled:invisible"
            title={prevStageName ? `Etapa anterior: ${prevStageName}` : undefined}
            aria-label="Etapa anterior"
          >
            <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2} />
          </button>
        )}
        {selectionMode ? (
          // Ocupa o lugar do pontinho colorido da etapa em vez de somar mais
          // um controle na fileira — o cabeçalho da coluna tem 256px e já
          // divide espaço entre nome, valor e contagem.
          <button
            type="button"
            onClick={() => onToggleSelectAll(stage.id)}
            disabled={selectingAll || deals.length === 0}
            title={`Selecionar todos os ${total} negócios desta etapa`}
            aria-label={`Selecionar todos os ${total} negócios de ${stage.name}`}
            className="shrink-0 text-neutral-400 transition-colors hover:text-neutral-900 disabled:opacity-40 dark:text-neutral-500 dark:hover:text-neutral-100 coarse:-m-2 coarse:p-2"
          >
            {selectingAll ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
            ) : deals.length > 0 && deals.every((d) => selectedIds.has(d.id)) ? (
              <CheckSquare className="h-3.5 w-3.5 text-neutral-900 dark:text-white" strokeWidth={2} />
            ) : (
              <Square className="h-3.5 w-3.5" strokeWidth={2} />
            )}
          </button>
        ) : blackNovember ? (
          <span className="flex h-4 w-4 shrink-0 items-center justify-center" aria-hidden="true">
            <AnimatedFire
              progress={90}
              className="text-orange-400"
              style={{ width: 10, height: 10 }}
            />
          </span>
        ) : (
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: stage.color ?? "#999" }}
          />
        )}
        <span
          title={stage.name}
          className={`min-w-0 truncate text-xs font-semibold tracking-wide uppercase ${
            blackNovember ? "text-violet-800 dark:text-violet-200" : "text-neutral-600 dark:text-neutral-400"
          }`}
        >
          {stage.name}
        </span>
        {sumValue > 0 && (
          <span
            className={`shrink-0 text-[10px] font-medium tabular-nums ${
              blackNovember ? "text-violet-500 dark:text-violet-400/70" : "text-neutral-400 dark:text-neutral-500"
            }`}
          >
            {formatCurrencyCompact(sumValue)}
          </span>
        )}
        <span
          className={`ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-[11px] font-medium tabular-nums ${
            blackNovember
              ? "bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300"
              : "bg-neutral-200/70 text-neutral-500 dark:bg-neutral-800/70 dark:text-neutral-400"
          }`}
        >
          {total}
        </span>
        {expanded && onGoToStage && (
          <button
            type="button"
            onClick={() => onGoToStage(1)}
            disabled={!nextStageName}
            className="icon-btn h-6 w-6 shrink-0 !p-0 disabled:invisible"
            title={nextStageName ? `Próxima etapa: ${nextStageName}` : undefined}
            aria-label="Próxima etapa"
          >
            <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} />
          </button>
        )}
        {onToggleExpand && (
          // Sempre visível (não só no hover): mostra que toda etapa expande.
          <button
            type="button"
            onClick={() => onToggleExpand(stage.id)}
            // Tablet e computador (md = 768px+); no celular o botão nem existe.
            // Já expandida (ex.: link aberto no celular), o de voltar aparece sempre.
            className={`group/expand h-6 w-6 shrink-0 items-center justify-center rounded-md transition-colors duration-200 ${expanded ? "inline-flex" : "hidden md:inline-flex"} ${
              expanded
                ? "bg-neutral-200/80 text-neutral-700 hover:bg-neutral-300/80 hover:text-neutral-900 dark:bg-neutral-700/60 dark:text-neutral-200 dark:hover:bg-neutral-700 dark:hover:text-white"
                : "text-neutral-400 hover:bg-neutral-200/80 hover:text-neutral-800 dark:text-neutral-500 dark:hover:bg-neutral-700/60 dark:hover:text-neutral-100"
            }`}
            title={expanded ? "Voltar ao funil (Esc)" : `Expandir ${stage.name}`}
            aria-label={expanded ? "Voltar ao funil" : `Expandir a etapa ${stage.name}`}
          >
            {expanded ? (
              <Minimize2 className="h-3.5 w-3.5 transition-transform duration-300 ease-smooth group-hover/expand:scale-90" strokeWidth={2} />
            ) : (
              <Maximize2 className="h-3.5 w-3.5 transition-transform duration-300 ease-smooth group-hover/expand:scale-110" strokeWidth={2} />
            )}
          </button>
        )}
      </div>
      {healthPct !== null && (
        // % sempre visível ao lado (não só no title/hover) — numa coluna com
        // milhares de negócios, 2-3% vira um traço tão fino que ficava
        // indistinguível de 0%, parecendo quebrado em vez de só "muito
        // baixo mesmo". Math.max(healthPct, 4) garante uma fatia mínima
        // visível sempre que for >0% de verdade — só fica com largura 0 se
        // for exatamente 0%.
        <div className="relative z-10 mx-3 mb-2 flex shrink-0 items-center gap-1.5" title={`${withTaskCount} de ${total} com tarefa pendente`}>
          <div
            className={`h-1.5 min-w-0 flex-1 overflow-hidden rounded-full ${
              blackNovember ? "bg-violet-100 dark:bg-violet-500/10" : "bg-neutral-200/70 dark:bg-neutral-800/70"
            }`}
          >
            <div
              className={`h-full rounded-full ${healthColor}`}
              style={{ width: `${healthPct > 0 ? Math.max(healthPct, 4) : 0}%` }}
            />
          </div>
          <span
            className={`shrink-0 text-[10px] font-medium tabular-nums ${
              blackNovember ? "text-violet-500 dark:text-violet-400/70" : "text-neutral-400 dark:text-neutral-500"
            }`}
          >
            {healthPct}%
          </span>
        </div>
      )}
      {/* overscroll-y-contain (não overscroll-contain nos dois eixos):
          quando o scroll vertical desta coluna chega no início/fim, impede
          que o "resto" do gesto passe pro ancestral (a página inteira) —
          sem isso, ao chegar no fim de uma coluna curta o scroll "vazava" e
          a página toda continuava rolando junto. Só no eixo Y de propósito:
          a coluna não rola horizontalmente sozinha (overflow-x-hidden), e o
          scroll horizontal de verdade é do container do Kanban (a linha
          inteira de colunas, ver abaixo). `overscroll-contain` nos dois
          eixos travava esse scroll horizontal sempre que o gesto começava
          em cima de uma coluna (só "vazava" pro container nos vãos entre
          colunas, onde não tinha essa div por cima) — daí o bug de scroll
          horizontal que só funcionava no vão entre etapas. */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        onWheel={cancelRestore}
        onTouchStart={cancelRestore}
        onPointerDown={cancelRestore}
        className="scrollbar-thin relative z-10 min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-y-contain px-2 pb-4"
      >
        {deals.length === 0 && (
          <p className="px-2 py-6 text-center text-xs text-neutral-400 dark:text-neutral-500">Nenhum negócio</p>
        )}
        <div style={{ position: "relative", height: deals.length * ROW_HEIGHT }}>
          {visibleDeals.map((deal, i) => (
            <div
              key={deal.id}
              style={{ position: "absolute", top: (startIndex + i) * ROW_HEIGHT, left: 0, right: 0, paddingBottom: CARD_GAP }}
            >
              <DealCard
                deal={deal}
                stageId={stage.id}
                blackNovember={blackNovember}
                selectionMode={selectionMode}
                selected={selectedIds.has(deal.id)}
                onToggleSelect={onToggleSelect}
                onContextMenu={onCardContextMenu}
                opened={expanded && deal.id === openedDealId}
                onOpen={expanded ? onOpenDeal : undefined}
              />
            </div>
          ))}
        </div>
        {/* Sem botão de "carregar mais" — o próximo lote já é buscado
            sozinho ao chegar perto do fim (ver handleScroll acima). Isso aqui
            é só um indício visual de que tem mais vindo, não uma ação. */}
        {loadingMore && (
          <div className="flex w-full items-center justify-center py-2">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-neutral-400 dark:text-neutral-500" />
          </div>
        )}
      </div>
    </div>
  );
});

// Ponto da faixa de tarefa — mesma régua atrasada→hoje→agendada→sem-tarefa
// de lib/task-urgency.ts, só a cor do indicador visual do card.
const URGENCY_DOT: Record<TaskUrgency, string> = {
  atrasada: "bg-red-500",
  hoje: "bg-amber-500",
  agendada: "bg-emerald-500",
  "sem-tarefa": "bg-neutral-300 dark:bg-neutral-700",
};

/** "Atrasada"/"Hoje" pro prazo mais próximo, ou dd/mm quando é uma data futura de verdade. */
function formatTaskDue(urgency: TaskUrgency, dueAt: Deal["nextTaskDueAt"]): string {
  if (urgency === "sem-tarefa" || !dueAt) return "";
  if (urgency === "atrasada") return "Atrasada";
  if (urgency === "hoje") return "Hoje";
  const d = typeof dueAt === "string" ? new Date(dueAt) : dueAt;
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
}

// Etapa expandida: mouse parado ~150 ms num cartão já começa a buscar o
// negócio (ver prefetchDealView) — o clique costuma abrir na hora. Passar o
// mouse correndo pela lista não dispara nada.
let prefetchTimer: ReturnType<typeof setTimeout> | null = null;
function startPrefetch(dealId: string) {
  if (prefetchTimer) clearTimeout(prefetchTimer);
  prefetchTimer = setTimeout(() => prefetchDealView(dealId), 150);
}
function cancelPrefetch() {
  if (prefetchTimer) clearTimeout(prefetchTimer);
  prefetchTimer = null;
}

// memo: sem isso, o rAF-throttle do scroll (acima) perde metade do valor —
// StageColumn ainda re-renderiza a cada frame rolado, e todo cartão visível
// re-renderizaria junto mesmo sem nenhuma prop sua ter mudado de verdade.
const DealCard = memo(function DealCard({
  deal,
  stageId,
  overlay,
  blackNovember = false,
  selectionMode = false,
  selected = false,
  onToggleSelect,
  onContextMenu,
  opened = false,
  onOpen,
}: {
  deal: Deal;
  stageId?: string;
  overlay?: boolean;
  blackNovember?: boolean;
  selectionMode?: boolean;
  selected?: boolean;
  onToggleSelect?: (stageId: string, dealId: string, shiftKey: boolean) => void;
  /**
   * Botão direito no card. O menu em si NÃO mora aqui: ele é desenhado uma
   * vez só, pelo KanbanBoard (ver cardMenu lá). Precisa ser assim porque com
   * seleção ativa o menu mostra as ações em massa, que dependem de estado e
   * de diálogos do board inteiro — e porque um menu por card, dentro de uma
   * coluna com scroll e overflow escondido, seria cortado nas bordas.
   * Ausente no card do DragOverlay (que é só a cópia que segue o mouse).
   */
  onContextMenu?: (e: React.MouseEvent, stageId: string, deal: Deal) => void;
  /** Aberto no painel ao lado (etapa expandida). */
  opened?: boolean;
  /** Etapa expandida: clique abre ao lado (Ctrl/Cmd+clique continua abrindo em outra aba). */
  onOpen?: (dealId: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: deal.id,
    data: { stageId },
  });

  const style = transform
    ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` }
    : undefined;

  const hasTasks = deal.taskTypes.length > 0;
  const stale = isStale(deal.stageEnteredAt);
  const urgency = classifyTaskUrgency(deal.nextTaskDueAt);
  const dueLabel = formatTaskDue(urgency, deal.nextTaskDueAt);

  const content = (
    <div
      className={`group relative rounded-lg border p-3 text-sm shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-all duration-200 ease-smooth hover:-translate-y-0.5 hover:shadow-md ${
        blackNovember
          ? stale
            ? "border-violet-200/80 border-l-2 border-l-amber-500/70 bg-white dark:border-violet-500/20 dark:border-l-amber-500/60 dark:bg-[#222129]"
            : "border-violet-200/80 bg-white dark:border-violet-500/20 dark:bg-[#222129]"
          : stale
            ? "border-neutral-200 border-l-2 border-l-amber-500/70 bg-white dark:border-neutral-800 dark:border-l-amber-500/50 dark:bg-neutral-900"
            : "border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900"
      } ${blackNovember ? "pipeline-black-november-card" : ""} ${isDragging ? "opacity-40" : ""} ${
        selected
          ? // cursor-context-menu: pedido explícito — card MARCADO vira o
            // alvo do clique direito (ver dica "Clique com o botão direito
            // num card marcado pra ver as ações" na barra de seleção), então
            // o cursor já avisa isso ao passar o mouse, sem precisar ler a
            // dica.
            `cursor-context-menu ${blackNovember ? "ring-2 ring-violet-600 dark:ring-violet-400" : "ring-2 ring-neutral-900 dark:ring-white"}`
          : opened
            ? "!border-brand ring-2 ring-brand/30 shadow-md dark:ring-brand/40"
            : ""
      }`}
    >
      {/* Ícone de mouse animado — pedido explícito: não basta o cursor do
          sistema mudar pra "context-menu" (em várias combinações de SO/
          navegador isso nem troca o desenho visível); aqui aparece um selo
          com o ícone + uma ondulação (animate-ping, looping) ao passar o
          mouse num card MARCADO, deixando claro que o botão direito abre as
          ações. MouseRight (não MousePointerClick, que lê como clique
          esquerdo/"abrir") desenha o botão DIREITO do mouse destacado — é o
          dedo certo pra não confundir com "clique pra abrir o negócio".
          pointer-events-none: é só um aviso visual, nunca intercepta o
          clique de verdade (que continua indo pro onContextMenu do card). */}
      {selected && (
        <span className="pointer-events-none absolute inset-0 z-20 hidden items-center justify-center group-hover:flex coarse:hidden!">
          <span className="relative flex h-9 w-9 items-center justify-center rounded-full bg-neutral-900/85 text-white shadow-lg dark:bg-white/90 dark:text-neutral-900">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-neutral-900/40 dark:bg-white/40" />
            <MouseRight className="relative h-4 w-4" strokeWidth={2.25} />
          </span>
        </span>
      )}
      {selectionMode && stageId && onToggleSelect && (
        // onPointerDown com stopPropagation: os listeners de arraste vivem
        // no wrapper (ver abaixo), então sem isso o simples apertar do
        // mouse na caixinha já começava a contar como início de arraste.
        // preventDefault no clique impede a navegação do <Link> em volta.
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onToggleSelect(stageId, deal.id, e.shiftKey);
          }}
          aria-label={selected ? `Desmarcar ${deal.name}` : `Selecionar ${deal.name}`}
          aria-pressed={selected}
          className="absolute top-1.5 left-1.5 z-10 rounded bg-white/90 p-0.5 text-neutral-400 backdrop-blur-sm transition-colors hover:text-neutral-900 dark:bg-neutral-900/90 dark:text-neutral-500 dark:hover:text-white"
        >
          {selected ? (
            <CheckSquare className="h-4 w-4 text-neutral-900 dark:text-white" strokeWidth={2} />
          ) : (
            <Square className="h-4 w-4" strokeWidth={2} />
          )}
        </button>
      )}
      {deal.hasUnreadWhatsApp && (
        <span className="absolute -top-1.5 -right-1.5 flex h-3 w-3" title="O lead respondeu">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-75" />
          <span className="relative inline-flex h-3 w-3 rounded-full bg-red-600" />
        </span>
      )}
      <div className="flex items-start justify-between gap-2">
        <p
          className={`min-w-0 truncate font-medium text-neutral-900 dark:text-neutral-100 ${selectionMode ? "pl-6" : ""}`}
          title={deal.name}
        >
          {deal.name}
        </p>
        <Avatar
          name={deal.owner.name}
          src={deal.owner.photoUrl}
          size="xs"
          className="transition-shadow hover:ring-2 hover:ring-neutral-300 hover:ring-offset-2 hover:ring-offset-white dark:hover:ring-neutral-600 dark:hover:ring-offset-neutral-900"
        />
      </div>
      <div className="mt-1 flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-xs text-neutral-500 dark:text-neutral-400">{deal.contact.name}</p>
        {deal.creditType && (
          <Badge tone={CREDIT_TYPE_TONE[deal.creditType] ?? "neutral"} size="sm" className="shrink-0 whitespace-nowrap">
            {deal.creditType}
          </Badge>
        )}
      </div>
      {/* Faixa de tarefa — borda sólida + ponto colorido + "texto · prazo"
          quando tem tarefa pendente (cor pela urgência: atrasada/hoje/
          agendada, ver lib/task-urgency.ts); tracejada quando não tem
          nenhuma. Antes era um badge discreto ("Sem tarefa") ou uma fileira
          de ícones sem prazo nenhum visível — a informação mais acionável do
          card (tem prazo? venceu?) precisa ser a mais visível, não a menos. */}
      <div className="mt-1.5">
        {hasTasks ? (
          <div
            className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium ${
              urgency === "atrasada"
                ? "border-red-200 bg-red-50 text-red-700 dark:border-red-900/60 dark:bg-red-500/10 dark:text-red-300"
                : urgency === "hoje"
                  ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900/60 dark:bg-amber-500/10 dark:text-amber-300"
                  : "border-neutral-200 bg-neutral-50 text-neutral-600 dark:border-neutral-800 dark:bg-neutral-800/50 dark:text-neutral-400"
            }`}
          >
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${URGENCY_DOT[urgency]}`} title={deal.taskTypes.join(", ")} />
            <span className="min-w-0 truncate">{deal.nextActivity}</span>
            {dueLabel && <span className="ml-auto shrink-0 tabular-nums">{dueLabel}</span>}
          </div>
        ) : (
          <div className="flex items-center gap-1.5 rounded-md border border-dashed border-red-400 px-2 py-1 text-[11px] font-medium text-red-500 dark:border-red-800/80 dark:text-red-400">
            <AlertTriangle className="h-3 w-3 shrink-0" strokeWidth={2} />
            Sem tarefa — agendar
          </div>
        )}
      </div>
      <div className="mt-2.5 flex items-center justify-between">
        {/* Valor com o mesmo peso do nome do negócio (era text-xs cinza,
            igual ao resto do card) — em pipeline de venda é o 2º dado mais
            escaneado depois do nome (quanto vale isso?), então precisa da
            mesma prioridade visual, não se misturar com metadado
            secundário. Mesmo raciocínio já usado acima pra faixa de tarefa. */}
        <span className="text-sm font-semibold tabular-nums text-neutral-900 dark:text-neutral-100">
          {formatCurrency(deal.value)}
        </span>
        <span
          title={`${daysSince(deal.stageEnteredAt)} dia${daysSince(deal.stageEnteredAt) === 1 ? "" : "s"} nesta etapa`}
          className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${
            stale ? "text-amber-600 dark:text-amber-500" : "text-neutral-400 dark:text-neutral-500"
          }`}
        >
          {stale && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500" />}
          {daysSince(deal.stageEnteredAt)}d
        </span>
      </div>
    </div>
  );

  if (overlay) return content;

  function openMenu(e: React.MouseEvent) {
    if (!onContextMenu || !stageId) return;
    // Substitui o menu do navegador: o de sempre ("abrir em nova aba",
    // "copiar link") não tem nada a ver com o negócio em si.
    e.preventDefault();
    e.stopPropagation();
    onContextMenu(e, stageId, deal);
  }

  // No modo seleção o cartão INTEIRO vira alvo de marcar/desmarcar — se
  // clicar nele ainda abrisse o negócio, um clique fora da caixinha
  // navegaria pra outra página e jogaria fora uma seleção que pode ter
  // centenas de itens.
  //
  // O arraste CONTINUA ligado aqui (ver listeners/setNodeRef abaixo):
  // arrastar um cartão marcado leva a seleção inteira pra etapa onde soltar,
  // mesmo com os negócios vindo de colunas diferentes (ver
  // moveSelectionToStage). Clique e arraste convivem porque o MouseSensor só
  // vira arraste depois de 4px de movimento (ver `sensors` lá em cima) —
  // clique parado continua sendo clique, e a caixinha em si trava o arraste
  // no próprio onPointerDown.
  if (selectionMode && stageId && onToggleSelect) {
    return (
      <div
        ref={setNodeRef}
        style={style}
        {...listeners}
        {...attributes}
        role="button"
        tabIndex={0}
        aria-pressed={selected}
        onContextMenu={openMenu}
        onClick={(e) => onToggleSelect(stageId, deal.id, e.shiftKey)}
        onKeyDown={(e) => {
          if (e.key === " " || e.key === "Enter") {
            e.preventDefault();
            onToggleSelect(stageId, deal.id, e.shiftKey);
          }
        }}
        className="touch-manipulation cursor-grab select-none active:cursor-grabbing"
      >
        {content}
      </div>
    );
  }

  return (
    // touch-manipulation (não touch-none): deixa o navegador rolar
    // normalmente ao arrastar o dedo — o TouchSensor com delay acima é quem
    // decide se virou um drag de verdade (dedo parado ~250ms) ou só um scroll.
    <div
      ref={setNodeRef}
      style={style}
      {...listeners}
      {...attributes}
      onContextMenu={openMenu}
      className="touch-manipulation"
    >
      <Link
        href={`/negocios/${deal.id}`}
        aria-current={opened ? "true" : undefined}
        onMouseEnter={onOpen ? () => startPrefetch(deal.id) : undefined}
        onMouseLeave={onOpen ? cancelPrefetch : undefined}
        onClick={(e) => {
          if (isDragging) {
            e.preventDefault();
            return;
          }
          if (onOpen && e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
            e.preventDefault();
            cancelPrefetch();
            onOpen(deal.id);
          }
        }}
      >
        {content}
      </Link>
    </div>
  );
});
