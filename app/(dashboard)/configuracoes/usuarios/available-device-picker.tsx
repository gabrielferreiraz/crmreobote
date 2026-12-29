"use client";

import { useEffect, useRef, useState } from "react";
import { Smartphone, X } from "lucide-react";
import { canonicalModel, PHONE_MODELS } from "@/lib/phone-devices/models";
import { effectiveStatus, type DeviceRow } from "@/lib/phone-devices/types";

export type PickedDevice = { id: string; type: "CELULAR" | "TABLET"; model: string; imei: string | null; line: string | null };

/** Celulares e tablets sem responsável e disponíveis (Celulares e Tablets). */
export async function fetchAvailablePhones(): Promise<DeviceRow[]> {
  const res = await fetch("/api/phone-devices", { cache: "no-store" });
  if (!res.ok) return [];
  const data = await res.json().catch(() => null);
  const list: DeviceRow[] = data?.devices ?? [];
  return list.filter((d) => effectiveStatus(d) === "DISPONIVEL");
}

function lastDigits(v: string | null) {
  return v ? `…${v.slice(-4)}` : null;
}

/**
 * Campo "Modelo do celular": ao clicar, lista os aparelhos DISPONÍVEIS no estoque
 * (escolher passa o aparelho para a pessoa) e, abaixo, os modelos para cadastrar um novo.
 */
export function AvailableDevicePicker({
  devices,
  loading,
  model,
  onModelChange,
  picked,
  onPick,
  onRemove,
  onOpen,
}: {
  devices: DeviceRow[];
  loading: boolean;
  model: string;
  onModelChange: (v: string) => void;
  picked: PickedDevice[];
  onPick: (d: PickedDevice) => void;
  onRemove: (id: string) => void;
  /** Chamado a cada vez que a lista abre — o pai atualiza os disponíveis. */
  onOpen?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const q = model.trim().toLowerCase();
  const pickedIds = new Set(picked.map((p) => p.id));
  const filtered = devices.filter((d) => !pickedIds.has(d.id) && (!q || `${d.model} ${d.imei1 ?? ""} ${d.imei2 ?? ""} ${d.line1 ?? ""}`.toLowerCase().includes(q)));
  const newModels = picked.length > 0 ? [] : PHONE_MODELS.filter((m) => !q || m.toLowerCase().includes(q));

  return (
    <div ref={boxRef} className="relative">
      {picked.length > 0 && (
        <div className="mb-1.5 flex flex-wrap gap-1.5">
          {picked.map((p) => (
            <span key={p.id} className="inline-flex items-center gap-1 rounded-full bg-emerald-50 py-0.5 pl-2 pr-1 text-xs font-medium text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
              <Smartphone className="h-3 w-3" strokeWidth={2} />
              {p.type === "TABLET" ? "Tablet" : "Celular"}: {p.model}
              {lastDigits(p.imei) ? ` ${lastDigits(p.imei)}` : ""}
              <button type="button" onClick={() => onRemove(p.id)} aria-label="Remover aparelho" className="rounded-full p-0.5 hover:bg-emerald-100">
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
        </div>
      )}
      <input
        value={model}
        onChange={(e) => {
          onModelChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => {
          setOpen(true);
          onOpen?.();
        }}
        onClick={() => setOpen(true)}
        onBlur={() => onModelChange(canonicalModel(model))}
        placeholder={picked.length > 0 ? "Adicionar outro aparelho" : "Escolha um disponível ou digite"}
        className="field-input"
        autoComplete="off"
      />
      {open && (
        <div className="absolute left-0 right-0 z-30 mt-1 max-h-72 overflow-y-auto rounded-md border border-neutral-200 bg-white p-1 shadow-lg dark:border-neutral-700 dark:bg-neutral-900">
          <p className="px-2 pb-1 pt-1.5 text-[11px] font-semibold uppercase text-neutral-400">Disponíveis agora</p>
          {loading && <p className="px-2 py-2 text-sm text-neutral-500">Carregando…</p>}
          {!loading && filtered.length === 0 && <p className="px-2 py-2 text-sm text-neutral-500">Nenhum aparelho disponível{q ? " com esse nome" : ""}.</p>}
          {filtered.map((d) => (
            <button
              key={d.id}
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onPick({ id: d.id, type: d.type, model: d.model, imei: d.imei1 ?? d.imei2, line: d.line1 });
                onModelChange("");
                setOpen(false);
              }}
              className="flex w-full items-center justify-between gap-3 rounded px-2 py-1.5 text-left text-sm hover:bg-neutral-100 dark:hover:bg-neutral-800"
            >
              <span className="font-medium text-neutral-900 dark:text-neutral-100">{d.type === "TABLET" ? "Tablet · " : ""}{d.model}</span>
              <span className="truncate text-xs text-neutral-500">
                {[lastDigits(d.imei1 ?? d.imei2 ?? d.serial) && `Final ${lastDigits(d.imei1 ?? d.imei2 ?? d.serial)}`, d.line1].filter(Boolean).join(" · ") || "sem identificação"}
              </span>
            </button>
          ))}
          {newModels.length > 0 && (
            <>
              <p className="px-2 pb-1 pt-2 text-[11px] font-semibold uppercase text-neutral-400">Cadastrar aparelho novo</p>
              {newModels.map((m) => (
                <button
                  key={m}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onModelChange(m);
                    setOpen(false);
                  }}
                  className="block w-full rounded px-2 py-1.5 text-left text-sm text-neutral-700 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800"
                >
                  {m}
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
