import { Activity, Package, Smartphone, Tablet } from "lucide-react";
import type { DeviceStats, GroupStats } from "@/lib/phone-devices/server";
import { ExportButton } from "./export-button";

function breakdown(g: GroupStats) {
  return `${g.inUse} em uso · ${g.available} disponíve${g.available === 1 ? "l" : "is"} · ${g.maintenance} em manutenção`;
}

export function RhReportsView({ stats }: { stats: DeviceStats }) {
  const cards = [
    { label: "Celulares", icon: Smartphone, value: String(stats.phones.total), hint: breakdown(stats.phones) },
    { label: "Tablets", icon: Tablet, value: String(stats.tablets.total), hint: breakdown(stats.tablets) },
    { label: "Índice de uso", icon: Activity, value: stats.usageRate === null ? "—" : `${stats.usageRate}%`, hint: "Aparelhos em uso sobre o total" },
    { label: "Ociosos", icon: Package, value: String(stats.idle), hint: "Disponíveis ou em manutenção" },
  ];
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-100 lg:text-2xl">Visão geral dos aparelhos</h1>
        <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
          Dados do cadastro de Celulares e Tablets{stats.lost > 0 ? ` · ${stats.lost} perdido${stats.lost > 1 ? "s" : ""} fora da conta` : ""}.
        </p>
      </div>
      <ExportButton endpoint="/api/reports/export/aparelhos" />
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:gap-4">
        {cards.map((c) => (
          <div key={c.label} className="card p-5">
            <div className="mb-3 flex items-center justify-between">
              <p className="text-xs font-medium tracking-wide text-neutral-500 uppercase dark:text-neutral-400">{c.label}</p>
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-light">
                <c.icon className="h-4 w-4 text-brand" strokeWidth={2} />
              </span>
            </div>
            <p className="text-3xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">{c.value}</p>
            <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{c.hint}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
