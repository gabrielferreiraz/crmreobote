"use client";

import { useRouter, usePathname, useSearchParams } from "next/navigation";

const OWNER_TABS = [
  { key: "comercial", label: "Comercial" },
  { key: "executivo", label: "Executivo" },
  { key: "facebook", label: "Facebook" },
  { key: "processos", label: "Processos" },
  { key: "cupons", label: "Cupons" },
] as const;

// Gerente: o Comercial dele e os Cupons (as outras abas são só do Dono).
const MANAGER_TABS = [
  { key: "comercial", label: "Comercial" },
  { key: "cupons", label: "Cupons" },
] as const;

// Administrativo: o relatório dele (processos e pós-venda) abre primeiro; o Comercial é a segunda aba.
const ADMINISTRATIVO_TABS = [
  { key: "administrativo", label: "Administrativo" },
  { key: "comercial", label: "Comercial" },
] as const;

type TabKey = "comercial" | "executivo" | "facebook" | "processos" | "administrativo" | "cupons";

/**
 * Alternância entre as visões de relatório — só aparece pro Dono (ver
 * relatorios/page.tsx; consultor/gerente/supervisor nunca tiveram acesso ao
 * módulo de Processos nem ao relatório de Facebook Ads, e Administrativo já
 * cai direto no relatório de processos, sem aba). Muda a URL (?view=), a
 * página (Server Component) decide o que renderizar.
 */
export function ReportTabs({ active, variant = "owner" }: { active: TabKey; variant?: "owner" | "manager" | "administrativo" }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const tabs = variant === "administrativo" ? ADMINISTRATIVO_TABS : variant === "manager" ? MANAGER_TABS : OWNER_TABS;
  // A aba que abre sozinha não precisa de ?view= na URL.
  const defaultKey = variant === "administrativo" ? "administrativo" : "comercial";

  function go(view: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (view === defaultKey) params.delete("view");
    else params.set("view", view);
    const qs = params.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
  }

  return (
    // sticky, não estático: as 3 abas levam pra ramos da página com alturas
    // bem diferentes (Comercial tem cabeçalho+filtros, Processos/Facebook não)
    // — numa troca de aba normal (document flow), a barra em si "pulava" de
    // lugar dependendo de onde a página anterior estava rolada. Presa no topo
    // do scroll, ela nunca se move, não importa o que muda embaixo dela. Fundo
    // sólido + blur porque, sendo sticky, conteúdo rola por baixo dela.
    <nav aria-label="Tipo de relatório" className="scrollbar-none overflow-x-auto">
      <div className="flex min-w-max gap-1">
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => go(tab.key)}
            aria-current={active === tab.key ? "page" : undefined}
            className={`min-h-9 rounded-md px-3.5 py-1.5 text-sm font-semibold transition-colors ${
              active === tab.key
                ? "bg-white text-neutral-900 shadow-sm dark:bg-neutral-800 dark:text-white"
                : "text-neutral-500 hover:bg-white/70 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-900 dark:hover:text-neutral-100"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>
    </nav>
  );
}
