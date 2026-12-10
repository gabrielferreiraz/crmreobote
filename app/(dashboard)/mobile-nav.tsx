"use client";

import { useState } from "react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { Home, Kanban, MessageCircle, CalendarDays, Menu, X, Plus, Users, BarChart3, Settings, LogOut, ChevronRight, Moon, Calculator, ClipboardList, MessageSquare, GraduationCap, Wallet, Table2, FileSpreadsheet, ClipboardCheck, Smartphone } from "lucide-react";
import { ThemeToggle } from "@/components/theme-toggle";
import { usePushSubscription } from "@/lib/use-push-subscription";
import { LoadingDots } from "@/components/loading-dots";
import { useHelpCenter } from "@/components/help/help-center";
import { useNewDeal } from "@/components/deals/new-deal-context";

type NavItem = {
  href: string;
  label: string;
  icon: typeof Home;
  exact?: boolean;
  alsoActiveOn?: string[];
};

const PRIMARY_ITEMS_VENDAS: NavItem[] = [
  { href: "/", label: "Início", icon: Home, exact: true },
  { href: "/pipeline", label: "Pipeline", icon: Kanban, alsoActiveOn: ["/negocios"] },
  { href: "/whatsapp", label: "WhatsApp", icon: MessageCircle },
  { href: "/agenda", label: "Agenda", icon: CalendarDays },
];

// Administrativo não vê Pipeline/Negócios — Processos ocupa o lugar dele
// como atalho principal, já que é a tela que ele de fato usa todo dia.
const PRIMARY_ITEMS_ADMINISTRATIVO: NavItem[] = [
  { href: "/", label: "Início", icon: Home, exact: true },
  { href: "/processos", label: "Processos", icon: ClipboardList },
  { href: "/whatsapp", label: "WhatsApp", icon: MessageCircle },
  { href: "/agenda", label: "Agenda", icon: CalendarDays },
];

// Administrativo que cadastra a cota: "Cadastros" é a tela principal do dia, ao lado do Início.
const PRIMARY_ITEMS_ADMINISTRATIVO_CADASTROS: NavItem[] = [
  { href: "/", label: "Início", icon: Home, exact: true },
  { href: "/cadastros", label: "Cadastros", icon: ClipboardCheck },
  { href: "/processos", label: "Processos", icon: ClipboardList },
  { href: "/whatsapp", label: "WhatsApp", icon: MessageCircle },
];
const OVERFLOW_ITEMS_ADMINISTRATIVO_CADASTROS: NavItem[] = [
  { href: "/agenda", label: "Agenda", icon: CalendarDays },
  { href: "/clientes", label: "Clientes", icon: Users },
  { href: "/relatorios", label: "Relatórios", icon: BarChart3 },
  { href: "/tabelas", label: "Tabelas", icon: Table2 },
  { href: "/configuracoes", label: "Configurações", icon: Settings },
];

// Financeiro: só o que usa — parcelas/comissões, clientes e agenda.
const PRIMARY_ITEMS_FINANCEIRO: NavItem[] = [
  { href: "/", label: "Início", icon: Home, exact: true },
  { href: "/clientes", label: "Clientes", icon: Users },
  { href: "/comissoes", label: "Comissões", icon: Wallet },
  { href: "/agenda", label: "Agenda", icon: CalendarDays },
];
const OVERFLOW_ITEMS_FINANCEIRO: NavItem[] = [{ href: "/configuracoes", label: "Configurações", icon: Settings }];

const OVERFLOW_ITEMS_VENDAS: NavItem[] = [
  { href: "/clientes", label: "Clientes", icon: Users },
  { href: "/processos", label: "Processos", icon: ClipboardList },
  { href: "/relatorios", label: "Relatórios", icon: BarChart3 },
  { href: "/tabelas", label: "Tabelas", icon: Table2 },
  { href: "/configuracoes", label: "Configurações", icon: Settings },
];

const OVERFLOW_ITEMS_ADMINISTRATIVO: NavItem[] = [
  { href: "/clientes", label: "Clientes", icon: Users },
  { href: "/relatorios", label: "Relatórios", icon: BarChart3 },
  { href: "/tabelas", label: "Tabelas", icon: Table2 },
  { href: "/configuracoes", label: "Configurações", icon: Settings },
];

const PRIMARY_ITEMS_RH: NavItem[] = [
  { href: "/", label: "Início", icon: Home, exact: true },
  { href: "/relatorios", label: "Relatórios", icon: BarChart3 },
  { href: "/celulares", label: "Aparelhos", icon: Smartphone },
];
const OVERFLOW_ITEMS_RH: NavItem[] = [{ href: "/configuracoes", label: "Configurações", icon: Settings }];

/**
 * Navegação inferior só do mobile (lg:hidden) — drag-and-drop e menus de
 * hover não funcionam bem no toque, então aqui é tudo tap-first: abas fixas
 * pras seções mais usadas + uma folha "Mais" pro resto.
 */
// A ação principal (FAB) muda com a tela — em vez de forçar "novo negócio"
// em todo canto do app, cada seção que tem uma ação de criação óbvia ganha
// seu próprio atalho; onde não faz sentido (Conversas, Início...), some.
const FAB_BY_SECTION: { match: (pathname: string) => boolean; href: string; label: string }[] = [
  { match: (p) => p.startsWith("/pipeline"), href: "/pipeline?novo=1", label: "Novo negócio" },
  { match: (p) => p.startsWith("/agenda"), href: "/agenda?novo=1", label: "Nova atividade" },
];

/** Mesmo motivo do NavLinkContent do menu superior — ícone e rótulo não mudam, só entra "..." flutuando ao lado do nome enquanto a rota carrega. */
function TabContent({ icon: Icon, label, isActive }: { icon: typeof Home; label: string; isActive: boolean }) {
  const { pending } = useLinkStatus();
  return (
    <>
      <span
        className={`flex h-7 w-11 items-center justify-center rounded-full transition-colors ${
          isActive ? "bg-brand-light dark:bg-brand-light" : ""
        }`}
      >
        <Icon className="h-4 w-4" strokeWidth={isActive ? 2.3 : 2} />
      </span>
      <span className="inline-flex items-center gap-0.5">
        {label}
        {pending && <LoadingDots />}
      </span>
    </>
  );
}

export function MobileNav({
  signOutAction,
  area = "VENDAS",
  isAdministrativo,
  academyHref,
  showCommissions = false,
  showSheets = false,
  showRegistrations = false,
  rhOnly = false,
}: {
  rhOnly?: boolean;
  signOutAction: () => Promise<void>;
  area?: string;
  isAdministrativo: boolean;
  /** "Planilhas" na folha "Mais" — só Administrativo e Dono (ver lib/sheets/access.ts). */
  showSheets?: boolean;
  /** "Cadastros" (fila de cotas) na folha "Mais" — só Administrativo e Dono. */
  showRegistrations?: boolean;
  /** "Comissões" na folha "Mais" — mesma regra do menu de cima (ver layout.tsx). */
  showCommissions?: boolean;
  /** Link "Treinamento" (Reobote Academy) — calculado no servidor (ver
   * app/(dashboard)/layout.tsx, getAcademyBaseUrl em lib/academy-oauth.ts)
   * porque depende de uma variável de ambiente que este componente cliente
   * não enxerga. `null` sem ACADEMY_URL configurado — o botão some. */
  academyHref: string | null;
}) {
  const pathname = usePathname();
  const [sheetOpen, setSheetOpen] = useState(false);
  const financeiro = area === "FINANCEIRO";
  const cadastrador = area === "ADMINISTRATIVO";
  const primaryItems = rhOnly
    ? PRIMARY_ITEMS_RH
    : financeiro
    ? PRIMARY_ITEMS_FINANCEIRO
    : cadastrador
      ? PRIMARY_ITEMS_ADMINISTRATIVO_CADASTROS
      : isAdministrativo
        ? PRIMARY_ITEMS_ADMINISTRATIVO
        : PRIMARY_ITEMS_VENDAS;
  const baseOverflowItems = rhOnly
    ? OVERFLOW_ITEMS_RH
    : financeiro
    ? OVERFLOW_ITEMS_FINANCEIRO
    : cadastrador
      ? OVERFLOW_ITEMS_ADMINISTRATIVO_CADASTROS
      : isAdministrativo
        ? OVERFLOW_ITEMS_ADMINISTRATIVO
        : OVERFLOW_ITEMS_VENDAS;
  const extraItems: NavItem[] = [
    ...(showRegistrations && !cadastrador ? [{ href: "/cadastros", label: "Cadastros", icon: ClipboardCheck }] : []),
    ...(showSheets ? [{ href: "/planilhas", label: "Planilhas", icon: FileSpreadsheet }] : []),
    ...(showCommissions && !financeiro ? [{ href: "/comissoes", label: "Comissões", icon: Wallet }] : []),
  ];
  // Extras entram antes de "Configurações" (sempre o último).
  const overflowItems = [...baseOverflowItems.slice(0, -1), ...extraItems, ...baseOverflowItems.slice(-1)];
  const { unsubscribe } = usePushSubscription();
  const openHelp = useHelpCenter();
  const { openNewDeal, preloadNewDeal } = useNewDeal();

  // Mesmo motivo do UserMenu (desktop): desativa a inscrição de push deste
  // navegador antes de sair, pra não deixar notificação de quem saiu
  // aparecendo num aparelho compartilhado depois do logout.
  async function handleSignOut(e: React.FormEvent) {
    e.preventDefault();
    await unsubscribe();
    await signOutAction();
  }

  const isOverflowActive = overflowItems.some((i) => pathname.startsWith(i.href)) || pathname.startsWith("/automacoes");
  const fab = FAB_BY_SECTION.find((f) => f.match(pathname));

  return (
    <>
      {fab?.href === "/pipeline?novo=1" && (
        <button
          type="button"
          data-help="new-deal"
          onClick={openNewDeal}
          onTouchStart={preloadNewDeal}
          className="fixed right-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-40 flex h-14 w-14 items-center justify-center rounded-full bg-brand text-white shadow-lg shadow-brand/25 active:scale-95 dark:shadow-brand/15 lg:hidden"
          aria-label={fab.label}
        >
          <Plus className="h-6 w-6" strokeWidth={2.5} />
        </button>
      )}
      {fab && fab.href !== "/pipeline?novo=1" && (
        <Link
          href={fab.href}
          className="fixed right-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-40 flex h-14 w-14 items-center justify-center rounded-full bg-brand text-white shadow-lg shadow-brand/25 active:scale-95 dark:shadow-brand/15 lg:hidden"
          aria-label={fab.label}
        >
          <Plus className="h-6 w-6" strokeWidth={2.5} />
        </Link>
      )}

      {/* A barra é um item do flex do shell. Como o próprio <main> é quem
          rola, ela continua parada no rodapé sem cobrir o conteúdo. */}
      <nav
        id="mobile-bottom-nav"
        data-help="nav"
        className="relative z-40 flex shrink-0 items-stretch justify-around border-t border-neutral-200/60 bg-white/85 pb-[env(safe-area-inset-bottom)] backdrop-blur-lg dark:border-white/10 dark:bg-neutral-900/80 lg:hidden"
      >
        {primaryItems.map((item) => {
          const isActive = item.exact
            ? pathname === item.href
            : pathname.startsWith(item.href) || (item.alsoActiveOn?.some((p) => pathname.startsWith(p)) ?? false);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex flex-1 flex-col items-center justify-center gap-0.5 py-2 text-[10px] font-medium transition-colors active:bg-neutral-100 dark:active:bg-neutral-800 ${
                isActive ? "text-brand dark:text-brand" : "text-neutral-400 dark:text-neutral-500"
              }`}
            >
              <TabContent icon={item.icon} label={item.label} isActive={isActive} />
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setSheetOpen(true)}
          data-help="help-launcher"
          className={`flex flex-1 flex-col items-center justify-center gap-0.5 py-2 text-[10px] font-medium transition-colors active:bg-neutral-100 dark:active:bg-neutral-800 ${
            isOverflowActive ? "text-brand dark:text-brand" : "text-neutral-400 dark:text-neutral-500"
          }`}
        >
          <span
            className={`flex h-7 w-11 items-center justify-center rounded-full transition-colors ${
              isOverflowActive ? "bg-brand-light dark:bg-brand-light" : ""
            }`}
          >
            <Menu className="h-4 w-4" strokeWidth={isOverflowActive ? 2.3 : 2} />
          </span>
          Mais
        </button>
      </nav>

      {sheetOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-neutral-900/40 backdrop-blur-md dark:bg-neutral-950/60"
            style={{ animation: "modal-backdrop-in 180ms var(--ease-smooth)" }}
            onClick={() => setSheetOpen(false)}
          />
          <div
            // max-h + overflow-y-auto: sem isso, numa tela baixa (celular
            // deitado, ou a lista crescendo no futuro) a folha inteira é
            // alta o bastante pra estourar por cima da viewport — como ela
            // nasce grudada embaixo (bottom-0) e cresce pra cima, o que
            // sobra é literalmente cortado no topo, sem nenhuma barra de
            // rolagem pra alcançar (Sair, Tema etc. ficavam inacessíveis).
            className="surface-glass-panel animate-sheet-up absolute inset-x-0 bottom-0 max-h-[85vh] overflow-y-auto rounded-t-2xl border-b-0 pb-[calc(env(safe-area-inset-bottom)+1rem)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-center pt-2.5 pb-1">
              <span className="h-1 w-9 rounded-full bg-neutral-200 dark:bg-neutral-700" />
            </div>
            <div className="p-4 pt-1">
              <div className="mb-3 flex items-center justify-between">
                <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Mais</p>
                <button type="button" onClick={() => setSheetOpen(false)} className="icon-btn" aria-label="Fechar">
                  <X className="h-4 w-4" strokeWidth={2} />
                </button>
              </div>
              <div className="card divide-y divide-neutral-100 overflow-hidden dark:divide-neutral-800">
                {overflowItems.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setSheetOpen(false)}
                    className="flex items-center gap-3 p-3 text-sm transition-colors active:bg-neutral-50 dark:active:bg-neutral-800/60"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-brand-light dark:bg-brand-light">
                      <item.icon className="h-3.5 w-3.5 text-brand dark:text-brand" strokeWidth={1.75} />
                    </span>
                    <span className="flex-1 font-medium text-neutral-700 dark:text-neutral-300">{item.label}</span>
                    <ChevronRight className="h-4 w-4 shrink-0 text-neutral-300 dark:text-neutral-600" strokeWidth={2} />
                  </Link>
                ))}
                {!isAdministrativo && (
                  <>
                    <a
                      href="/api/simulador-sso"
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => setSheetOpen(false)}
                      className="flex items-center gap-3 p-3 text-sm transition-colors active:bg-neutral-50 dark:active:bg-neutral-800/60"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-brand-light dark:bg-brand-light">
                        <Calculator className="h-4 w-4 text-brand dark:text-brand" strokeWidth={1.75} />
                      </span>
                      <span className="flex-1 font-medium text-neutral-700 dark:text-neutral-300">Simulador</span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-neutral-300 dark:text-neutral-600" strokeWidth={2} />
                    </a>
                    {/* Mesmo padrão do Simulador acima — link SIMPLES pro `/auth/start` da
                        Academy (ela inicia o fluxo OAuth sozinha a partir daí, ver
                        app/api/academy/authorize/route.ts). */}
                    {academyHref && (
                      <a
                        href={academyHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => setSheetOpen(false)}
                        className="flex items-center gap-3 p-3 text-sm transition-colors active:bg-neutral-50 dark:active:bg-neutral-800/60"
                      >
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-brand-light dark:bg-brand-light">
                          <GraduationCap className="h-4 w-4 text-brand dark:text-brand" strokeWidth={1.75} />
                        </span>
                        <span className="flex-1 font-medium text-neutral-700 dark:text-neutral-300">Treinamento</span>
                        <ChevronRight className="h-4 w-4 shrink-0 text-neutral-300 dark:text-neutral-600" strokeWidth={2} />
                      </a>
                    )}
                  </>
                )}
                {/* A Central de ajuda não tem botão flutuante no celular (esse
                    canto já é do "+" logo acima) — o caminho dela é aqui. Abre
                    o MESMO painel do desktop, montado uma vez no layout. */}
                <button
                  type="button"
                  onClick={() => {
                    setSheetOpen(false);
                    openHelp();
                  }}
                  className="flex w-full items-center gap-3 p-3 text-left text-sm transition-colors active:bg-neutral-50 dark:active:bg-neutral-800/60"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-brand-light dark:bg-brand-light">
                    <MessageSquare className="h-4 w-4 text-brand dark:text-brand" fill="currentColor" strokeWidth={1.5} />
                  </span>
                  <span className="flex-1 font-medium text-neutral-700 dark:text-neutral-300">Central de ajuda</span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-neutral-300 dark:text-neutral-600" strokeWidth={2} />
                </button>
              </div>

              <div className="card mt-2 flex items-center gap-3 p-3 text-sm">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-brand-light dark:bg-brand-light">
                  <Moon className="h-4 w-4 text-brand dark:text-brand" strokeWidth={1.75} />
                </span>
                <span className="flex-1 font-medium text-neutral-700 dark:text-neutral-300">Tema</span>
                <ThemeToggle />
              </div>

              <form action={signOutAction} onSubmit={handleSignOut}>
                <button
                  type="submit"
                  className="card mt-2 flex w-full items-center gap-3 p-3 text-left text-sm text-red-600 transition-colors active:bg-red-50 dark:text-red-400 dark:active:bg-red-500/10"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-red-50 dark:bg-red-500/10">
                    <LogOut className="h-4 w-4" strokeWidth={1.75} />
                  </span>
                  <span className="flex-1 font-medium">Sair</span>
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
