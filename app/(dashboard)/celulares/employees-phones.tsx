"use client";

import { useMemo, useState } from "react";
import { Pencil, Smartphone, UserRound } from "lucide-react";
import { AREA_LABELS } from "@/lib/areas";
import type { DeviceRow } from "@/lib/phone-devices/types";
import { applyStatus, StatusFilter, type StatusFilterValue } from "./status-filter";

type Person = { key: string; name: string; subtitle: string; devices: DeviceRow[] };

function initials(name: string) {
  const p = name.trim().split(/\s+/);
  return ((p[0]?.[0] ?? "") + (p.length > 1 ? (p[p.length - 1][0] ?? "") : "")).toUpperCase();
}

/**
 * Funcionários (retaguarda e diretoria): um cartão por PESSOA, com os aparelhos dela em etiquetas.
 * Visual diferente dos colaboradores (que são tabelas por modelo) de propósito: o grupo é pequeno
 * e o que importa é "quem tem o quê", não conferir IMEI linha a linha.
 */
export function EmployeesPhones({ devices: allDevices, onEdit }: { devices: DeviceRow[]; onEdit: (d: DeviceRow) => void }) {
  const [status, setStatus] = useState<StatusFilterValue>("TODOS");
  const devices = useMemo(() => applyStatus(allDevices, status), [allDevices, status]);
  const people = useMemo(() => {
    const map = new Map<string, Person>();
    for (const d of devices) {
      const name = d.holder?.name ?? d.holderName ?? "Sem nome";
      const key = d.holder?.id ?? `n:${name.toLowerCase()}`;
      const p = map.get(key) ?? { key, name, subtitle: d.context?.trim() || (d.holder ? (d.holder.area === "VENDAS" ? "Diretoria" : AREA_LABELS[d.holder.area]) : "Funcionário"), devices: [] };
      p.devices.push(d);
      map.set(key, p);
    }
    // A busca já vem aplicada pela página (devices-view): aqui só agrupa e ordena.
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
  }, [devices]);

  return (
    <section className="space-y-3" aria-labelledby="funcionarios-titulo">
      <div>
        <h1 id="funcionarios-titulo" className="text-lg font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">Funcionários</h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">Retaguarda e diretoria — {people.length} {people.length === 1 ? "pessoa" : "pessoas"}.</p>
      </div>
      <StatusFilter devices={allDevices} value={status} onChange={setStatus} />
      {people.length === 0 ? (
        <p className="rounded-xl border border-dashed border-neutral-200 p-6 text-center text-sm text-neutral-400 dark:border-neutral-800">Nenhum funcionário com celular.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {people.map((p) => (
            <article key={p.key} className="rounded-xl border border-neutral-200 border-l-4 border-l-brand bg-white p-4 dark:border-neutral-800 dark:border-l-brand dark:bg-neutral-900">
              <header className="flex items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-light text-sm font-semibold text-brand">
                  {initials(p.name) || <UserRound className="h-4 w-4" strokeWidth={2} />}
                </span>
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-semibold text-neutral-900 dark:text-neutral-100">{p.name}</h3>
                  <p className="truncate text-xs text-neutral-500 dark:text-neutral-400">{p.subtitle}</p>
                </div>
              </header>
              <ul className="mt-3 space-y-1.5">
                {p.devices.map((d) => (
                  <li key={d.id}>
                    <button
                      type="button"
                      onClick={() => onEdit(d)}
                      className="group flex w-full items-center gap-2 rounded-lg bg-neutral-50 px-2.5 py-1.5 text-left text-sm text-neutral-700 hover:bg-neutral-100 dark:bg-neutral-800/60 dark:text-neutral-200 dark:hover:bg-neutral-800"
                    >
                      <Smartphone className="h-3.5 w-3.5 shrink-0 text-neutral-400" strokeWidth={2} />
                      <span className="min-w-0 flex-1 truncate">{d.model}</span>
                      <span className="text-xs text-neutral-400">{d.imei1 ?? d.imei2 ? `IMEI …${(d.imei1 ?? d.imei2)!.slice(-6)}` : "sem IMEI"}</span>
                      <Pencil className="h-3 w-3 shrink-0 text-neutral-300 opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100" strokeWidth={2} />
                    </button>
                  </li>
                ))}
              </ul>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
