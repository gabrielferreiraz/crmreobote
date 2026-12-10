import { Activity, Package, Smartphone, Tablet } from "lucide-react";

// Só o visual por enquanto: os números serão ligados à tabela PhoneDevice.
const CARDS = [
  { label: "Celulares", icon: Smartphone, hint: "Em uso e em estoque" },
  { label: "Tablets", icon: Tablet, hint: "Em uso e em estoque" },
  { label: "Índice de uso", icon: Activity, hint: "Aparelhos em uso sobre o total" },
  { label: "Ociosos", icon: Package, hint: "Disponíveis ou em manutenção" },
];

export function RhReportsView() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-100 lg:text-2xl">Visão geral dos aparelhos</h1>
        <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">Os números aparecem quando o cadastro for ativado.</p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:gap-4">
        {CARDS.map((c) => (
          <div key={c.label} className="card p-5">
            <div className="mb-3 flex items-center justify-between">
              <p className="text-xs font-medium tracking-wide text-neutral-500 uppercase dark:text-neutral-400">{c.label}</p>
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-light">
                <c.icon className="h-4 w-4 text-brand" strokeWidth={2} />
              </span>
            </div>
            <p className="text-3xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">—</p>
            <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{c.hint}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
