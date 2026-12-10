"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search, Users, Kanban, Loader2 } from "lucide-react";
import { Modal } from "./modal";
import { trackUse } from "@/lib/feature-usage/track";

const QUICK_LINKS = [
  { href: "/", label: "Início" },
  { href: "/clientes", label: "Clientes" },
  { href: "/negocios", label: "Negócios" },
  { href: "/pipeline", label: "Pipeline" },
  { href: "/whatsapp", label: "WhatsApp" },
  { href: "/agenda", label: "Agenda" },
  { href: "/relatorios", label: "Relatórios" },
  { href: "/tabelas", label: "Tabelas" },
  { href: "/configuracoes", label: "Configurações" },
];

type Result = {
  contacts: { id: string; name: string; email: string | null; whatsapp: string | null; ownerName: string | null }[];
  deals: {
    id: string;
    name: string;
    contact: { name: string };
    ownerName: string | null;
    status: "OPEN" | "WON" | "LOST";
  }[];
};

// Mesmo texto de deals-list.tsx/deal-detail.tsx (não centralizado — são só
// 3 valores, repetir aqui é mais simples que criar um módulo compartilhado
// só pra isto, mesmo padrão que o resto do código já segue).
const DEAL_STATUS_LABELS: Record<Result["deals"][number]["status"], string> = {
  OPEN: "Em andamento",
  WON: "Ganho",
  LOST: "Perdido",
};

// Só o gatilho ("abrir a busca") — o botão em si não precisa de mais nada
// do estado interno (query/resultados/etc.), só de saber COMO pedir pra
// abrir. `null` fora do Provider (nunca deve acontecer de verdade, ver
// CommandPalette abaixo).
const CommandPaletteContext = createContext<(() => void) | null>(null);

/**
 * Estado ÚNICO da busca (aberto/fechado, texto digitado, resultados,
 * listener global de Cmd+K) — montado 1x aqui, em layout.tsx, mesmo padrão
 * de UndoProvider (contexto + hook consumido em vários lugares, sem
 * duplicar estado nenhum).
 *
 * Antes disso existir, CommandPalette era um componente com o PRÓPRIO
 * estado completo, e cada botão de busca na tela (desktop cheio, desktop
 * compacto, cabeçalho mobile) montava a própria instância dele — inclusive
 * o próprio `document.addEventListener("keydown", ...)` do Cmd+K. Como o
 * cabeçalho de desktop e o de mobile ficam os DOIS montados ao mesmo tempo
 * (alternados só por CSS — `hidden lg:flex`/`lg:hidden`, nunca desmontados —
 * mesmo padrão já corrigido em Agenda pro Google Calendar, ver
 * agenda-client.tsx), Cmd+K dava um bug de verdade: os DOIS listeners
 * disparavam juntos, abrindo DOIS modais de busca empilhados, cada um com
 * o próprio estado — Esc só fechava o de cima, o de baixo ficava preso
 * aberto. Um Provider só, com um `open` acionado por qualquer botão, corta
 * isso de vez — só existe um modal, uma busca, um listener de teclado, não
 * importa quantos botões (trigger) apareçam na tela ao mesmo tempo.
 */
export function CommandPaletteProvider({ children, disabled = false }: { children: React.ReactNode; disabled?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Result>({ contacts: [], deals: [] });
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Uma função só pros dois caminhos de abertura (atalho Cmd+K e botão de
  // busca) — medir só um dos dois daria metade do uso real.
  const openPalette = useCallback(() => {
    trackUse("busca.abrir");
    setQuery("");
    setResults({ contacts: [], deals: [] });
    setSearching(false);
    setSearchError(false);
    setOpen(true);
  }, []);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (!disabled && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        openPalette();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [openPalette, disabled]);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  useEffect(() => {
    if (!open || !query.trim()) return;
    // AbortController além do debounce: digitar continua enquanto a busca
    // anterior está no ar, e sem cancelar (a) a consulta antiga segue
    // custando banco à toa e (b) uma resposta atrasada da busca ANTERIOR
    // pode chegar depois da nova e repintar a lista com o resultado errado.
    const controller = new AbortController();
    let requestTimeout: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    // Cancelar só quando existe requisição no ar, e sempre com motivo.
    //
    // Abortar um controller que ainda não foi usado em fetch nenhum gera um
    // AbortError que ninguém está esperando — nenhuma promessa foi criada
    // ainda pra recebê-lo —, e o overlay do Next o mostra como erro de
    // runtime ("signal is aborted without reason"). Acontece o tempo todo em
    // desenvolvimento por causa do StrictMode: ele monta o efeito, roda a
    // limpeza na hora e monta de novo, sempre dentro dos 200ms do debounce,
    // ou seja, antes de o fetch começar.
    //
    // O motivo explícito não é enfeite: sem ele a mensagem é literalmente
    // "aborted without reason", que não diz se a busca foi cancelada por
    // troca de termo ou por estouro de tempo.
    let inFlight = false;
    function abortSearch(reason: string) {
      if (!inFlight) return;
      inFlight = false;
      controller.abort(new DOMException(reason, "AbortError"));
    }
    const timeout = setTimeout(async () => {
      inFlight = true;
      try {
        requestTimeout = setTimeout(() => {
          timedOut = true;
          abortSearch("A busca demorou demais para responder.");
        }, 10_000);
        const res = await fetch(`/api/search?q=${encodeURIComponent(query)}`, { signal: controller.signal });
        if (!res.ok) throw new Error("search_failed");
        const data = await res.json();
        setResults(data);
        setSearchError(false);
      } catch {
        if (timedOut || !controller.signal.aborted) setSearchError(true);
        // Abort (trocou o termo/fechou a busca) ou falha de rede — mantém o
        // último resultado bom; o spinner é desligado no finally abaixo.
      } finally {
        inFlight = false;
        if (requestTimeout) clearTimeout(requestTimeout);
        if (timedOut || !controller.signal.aborted) setSearching(false);
      }
    }, 200);
    return () => {
      abortSearch("Busca cancelada: o termo mudou ou a janela fechou.");
      clearTimeout(timeout);
      if (requestTimeout) clearTimeout(requestTimeout);
    };
  }, [open, query]);

  function handleQueryChange(value: string) {
    setQuery(value);
    if (value.trim()) {
      setSearching(true);
      setSearchError(false);
    } else {
      setResults({ contacts: [], deals: [] });
      setSearching(false);
      setSearchError(false);
    }
  }

  function closePalette() {
    setOpen(false);
    setSearching(false);
  }

  function go(href: string) {
    closePalette();
    router.push(href);
  }

  const filteredLinks = QUICK_LINKS.filter((l) =>
    l.label.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const hasResults = filteredLinks.length > 0 || results.contacts.length > 0 || results.deals.length > 0;

  return (
    <CommandPaletteContext.Provider value={openPalette}>
      {children}

      {open && (
        <Modal onClose={closePalette} maxWidth="max-w-lg">
          <div className="flex items-center gap-2 border-b border-neutral-200 pb-3 dark:border-neutral-800">
            {searching ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin text-neutral-400" strokeWidth={2} />
            ) : (
              <Search className="h-4 w-4 shrink-0 text-neutral-400" strokeWidth={2} />
            )}
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => handleQueryChange(e.target.value)}
              placeholder="Buscar clientes, negócios..."
              className="w-full bg-transparent text-sm text-neutral-900 outline-none placeholder:text-neutral-400 dark:text-neutral-100"
            />
          </div>

          <div className="scrollbar-thin max-h-80 overflow-y-auto pt-2 pb-2">
            {!hasResults && searching && (
              <p className="flex items-center justify-center gap-2 px-1 py-6 text-center text-sm text-neutral-400 dark:text-neutral-500">
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                Buscando...
              </p>
            )}

            {searchError && !searching && (
              <p className="px-1 py-6 text-center text-sm text-red-600 dark:text-red-400">
                Não foi possível buscar agora. Tente novamente.
              </p>
            )}

            {!hasResults && !searching && !searchError && (
              <p className="px-1 py-6 text-center text-sm text-neutral-400 dark:text-neutral-500">
                Nada encontrado.
              </p>
            )}

            {filteredLinks.length > 0 && (
              <div className="pb-2">
                <p className="px-1 pb-1 text-[11px] font-medium tracking-wide text-neutral-400 uppercase dark:text-neutral-500">
                  Navegar
                </p>
                {filteredLinks.map((l) => (
                  <button
                    key={l.href}
                    onClick={() => go(l.href)}
                    className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm text-neutral-800 transition-colors hover:bg-brand-light hover:text-brand dark:text-neutral-200 dark:hover:bg-brand-light dark:hover:text-brand"
                  >
                    {l.label}
                  </button>
                ))}
              </div>
            )}

            {results.contacts.length > 0 && (
              <div className="pb-2">
                <p className="px-1 pb-1 text-[11px] font-medium tracking-wide text-neutral-400 uppercase dark:text-neutral-500">
                  Clientes
                </p>
                {results.contacts.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => go(`/clientes/${c.id}`)}
                    className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm text-neutral-800 transition-colors hover:bg-brand-light hover:text-brand dark:text-neutral-200 dark:hover:bg-brand-light dark:hover:text-brand"
                  >
                    <Users className="mt-0.5 h-3.5 w-3.5 shrink-0 text-neutral-400" strokeWidth={2} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{c.name}</span>
                      {/* WhatsApp em linha própria, logo abaixo do nome — pedido
                          explícito: quando vários clientes têm o MESMO nome
                          (comum em bases grandes), o número é o jeito rápido de
                          saber qual é qual antes de abrir. Só aparece quando
                          o contato tem WhatsApp cadastrado — não força a linha
                          pra quem não tem. */}
                      {c.whatsapp && (
                        <span className="block truncate text-xs text-neutral-400 dark:text-neutral-500">{c.whatsapp}</span>
                      )}
                      <span className="block truncate text-xs text-neutral-400 dark:text-neutral-500">
                        {c.ownerName ? `Responsável: ${c.ownerName}` : "Sem responsável"}
                        {c.email && ` · ${c.email}`}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}

            {results.deals.length > 0 && (
              <div>
                <p className="px-1 pb-1 text-[11px] font-medium tracking-wide text-neutral-400 uppercase dark:text-neutral-500">
                  Negócios
                </p>
                {results.deals.map((d) => (
                  <button
                    key={d.id}
                    onClick={() => go(`/negocios/${d.id}`)}
                    className="flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm text-neutral-800 transition-colors hover:bg-brand-light hover:text-brand dark:text-neutral-200 dark:hover:bg-brand-light dark:hover:text-brand"
                  >
                    <Kanban className="mt-0.5 h-3.5 w-3.5 shrink-0 text-neutral-400" strokeWidth={2} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{d.name}</span>
                      <span className="block truncate text-xs text-neutral-400 dark:text-neutral-500">
                        {d.contact.name}
                        {d.ownerName && ` · Responsável: ${d.ownerName}`}
                        {" · "}
                        {/* Status do negócio — pedido explícito: mostrar se
                            está em andamento, ganho ou perdido, sem tirar
                            nada que já tinha na linha. Ganho/Perdido em cor
                            pra bater o olho rápido; Em andamento (o estado
                            mais comum) fica na mesma cor neutra do resto. */}
                        <span
                          className={
                            d.status === "WON"
                              ? "text-emerald-600 dark:text-emerald-400"
                              : d.status === "LOST"
                                ? "text-red-600 dark:text-red-400"
                                : ""
                          }
                        >
                          {DEAL_STATUS_LABELS[d.status]}
                        </span>
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </Modal>
      )}
    </CommandPaletteContext.Provider>
  );
}

/**
 * Só o BOTÃO que abre a busca — sem estado próprio nenhum, chama o gatilho
 * do CommandPaletteProvider (montado 1x em layout.tsx, ver comentário lá).
 * Pode aparecer em quantos lugares quiser ao mesmo tempo (desktop cheio,
 * desktop compacto, cabeçalho mobile — hoje já ficam 2 montados ao mesmo
 * tempo, alternados por CSS) sem duplicar listener nem estado nenhum.
 */
export function CommandPalette({ compact = false }: { compact?: boolean }) {
  const openPalette = useContext(CommandPaletteContext);

  function handleClick() {
    openPalette?.();
  }

  // data-help: âncora do tour guiado da Central de ajuda (lib/help/tours.ts).
  // Os dois formatos levam o mesmo nome — o tour destaca o que estiver
  // VISÍVEL na largura de janela do momento (ver findTarget em help-tour.tsx).
  return compact ? (
    <button onClick={handleClick} data-help="search" className="icon-btn" aria-label="Buscar">
      <Search className="h-4 w-4" strokeWidth={2} />
    </button>
  ) : (
    <button
      onClick={handleClick}
      data-help="search"
      className="flex h-9 w-48 shrink-0 items-center gap-2 rounded-lg border border-neutral-200 bg-white px-3 text-sm text-neutral-400 shadow-sm transition-all duration-150 hover:border-neutral-300 hover:shadow dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-500 dark:hover:border-neutral-600"
    >
      <Search className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
      <span className="flex-1 truncate text-left whitespace-nowrap">Buscar...</span>
      <kbd className="shrink-0 rounded border border-neutral-200 bg-neutral-50 px-1 py-0.5 font-mono text-[9px] font-medium text-neutral-400 dark:border-neutral-700 dark:bg-neutral-800 dark:text-neutral-500">
        ⌘K
      </kbd>
    </button>
  );
}
