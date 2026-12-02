import { Ticket } from "lucide-react";

/**
 * "Meus cupons" no topo do Início — só a quantidade do próprio usuário (o número vem da
 * sessão no servidor, ver app/(dashboard)/page.tsx). Discreto: uma pílula âmbar que no
 * celular fica ao lado da saudação e não empurra o resto da tela.
 */
export function MyCouponsCard({ coupons }: { coupons: number }) {
  return (
    <div
      className="group flex shrink-0 items-center gap-2.5 rounded-xl border border-amber-200/80 bg-gradient-to-br from-amber-50 to-amber-100/60 px-3 py-2 shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md dark:border-amber-500/25 dark:from-amber-500/10 dark:to-amber-500/5"
      title="Seus cupons de participação"
    >
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 transition-transform duration-200 group-hover:-rotate-6 dark:text-amber-300">
        <Ticket className="h-4 w-4" strokeWidth={2.25} />
      </span>
      <div className="leading-tight">
        <p className="text-[10px] font-semibold tracking-[0.12em] text-amber-700/80 uppercase dark:text-amber-300/80">Meus cupons</p>
        <p className="text-base font-semibold tabular-nums text-amber-900 dark:text-amber-100">
          {coupons.toLocaleString("pt-BR")} <span className="text-xs font-medium">{coupons === 1 ? "cupom" : "cupons"}</span>
        </p>
      </div>
    </div>
  );
}
