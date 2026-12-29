"use client";

import { effectiveStatus, STATUS_LABELS, type DeviceRow, type DeviceStatusValue } from "@/lib/phone-devices/types";

export type StatusFilterValue = DeviceStatusValue | "TODOS";

export function applyStatus(list: DeviceRow[], value: StatusFilterValue): DeviceRow[] {
  return value === "TODOS" ? list : list.filter((d) => effectiveStatus(d) === value);
}

/** Filtro por situação do aparelho (Todos / Disponível / Em uso / Manutenção / Perdido), com contagem. */
export function StatusFilter({ devices, value, onChange }: { devices: DeviceRow[]; value: StatusFilterValue; onChange: (v: StatusFilterValue) => void }) {
  const counts: Record<string, number> = {};
  for (const d of devices) counts[effectiveStatus(d)] = (counts[effectiveStatus(d)] ?? 0) + 1;
  const options: { key: StatusFilterValue; label: string; n: number }[] = [
    { key: "TODOS", label: "Todos", n: devices.length },
    ...(Object.keys(STATUS_LABELS) as DeviceStatusValue[]).map((k) => ({ key: k as StatusFilterValue, label: STATUS_LABELS[k], n: counts[k] ?? 0 })),
  ];
  return (
    <div role="group" aria-label="Filtrar por status" className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button
          key={o.key}
          type="button"
          onClick={() => onChange(o.key)}
          aria-pressed={value === o.key}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors ${value === o.key ? "border-brand bg-brand-light text-brand" : "border-neutral-200 text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-800"}`}
        >
          {o.label}
          <span className="text-neutral-400 dark:text-neutral-500">{o.n}</span>
        </button>
      ))}
    </div>
  );
}
