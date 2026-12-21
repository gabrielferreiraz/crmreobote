"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CardSim, X } from "lucide-react";
import { SectionCard } from "@/components/section-card";
import type { DeviceRow } from "@/lib/phone-devices/types";

const CARRIERS = ["Vivo", "Claro"] as const;
type Carrier = (typeof CARRIERS)[number];

// A operadora fica escrita na própria linha do aparelho ("(65) 99999-0000 Vivo"): não há campo separado no banco.
type Chip = { device: DeviceRow; field: "line1" | "line2"; value: string; carrier: Carrier | null };

export function listChips(devices: DeviceRow[]): Chip[] {
  return devices.flatMap((device) =>
    (["line1", "line2"] as const).flatMap((field) => {
      const value = device[field]?.trim();
      if (!value) return [];
      return [{ device, field, value, carrier: CARRIERS.find((c) => new RegExp(`\\b${c}\\b`, "i").test(value)) ?? null }];
    }),
  );
}

type CarrierProps = { chips: Chip[]; saving: string | null; onRemove: (chip: Chip) => void };

export function VivoChips({ chips, ...props }: CarrierProps) {
  return <CarrierCard title="Vivo" accent="border-l-violet-500" chips={chips.filter((c) => c.carrier === "Vivo")} {...props} />;
}

export function ClaroChips({ chips, ...props }: CarrierProps) {
  return <CarrierCard title="Claro" accent="border-l-red-500" chips={chips.filter((c) => c.carrier === "Claro")} {...props} />;
}

function keyOf(c: Chip) {
  return `${c.device.id}-${c.field}`;
}

/** O número sem o nome da operadora. */
function numberOf(c: Chip) {
  return c.carrier ? c.value.replace(new RegExp(`[\\s·-]*\\b${c.carrier}\\b`, "i"), "").trim() : c.value;
}

function holderOf(d: DeviceRow) {
  return d.holder?.name ?? d.holderName ?? "Sem responsável";
}

function CarrierCard({ title, accent, chips, saving, onRemove }: CarrierProps & { title: Carrier; accent: string }) {
  return (
    <SectionCard icon={CardSim} title={title} description={`${chips.length} ${chips.length === 1 ? "chip" : "chips"}`}>
      {chips.length === 0 ? (
        <p className="px-6 py-8 text-center text-sm text-neutral-400 dark:text-neutral-500">Nenhum chip {title}.</p>
      ) : (
        <ul className="space-y-1.5 p-4">
          {chips.map((c) => (
            <li key={keyOf(c)} className={`flex items-center gap-2 rounded-lg border-l-4 bg-neutral-50 px-3 py-2 text-sm dark:bg-white/[0.04] ${accent}`}>
              <div className="min-w-0 flex-1">
              <p className="font-medium text-neutral-900 dark:text-neutral-100">{numberOf(c) || c.value}</p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">{holderOf(c.device)} · {c.device.model}</p>
              </div>
              <button type="button" className="icon-btn" title={`Remover da ${title}`} aria-label={`Remover ${numberOf(c)} da ${title}`} disabled={saving === keyOf(c)} onClick={() => onRemove(c)}>
                <X className="h-3.5 w-3.5" strokeWidth={2} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

export function ChipsSection({ devices, search }: { devices: DeviceRow[]; search: string }) {
  const router = useRouter();
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const q = search.trim().toLowerCase();
  const chips = listChips(devices).filter((c) => !q || [c.value, holderOf(c.device), c.device.model].some((v) => v.toLowerCase().includes(q)));
  const unknown = chips.filter((c) => c.carrier === null);

  /** carrier null = tira a operadora e o chip volta para "Sem operadora". */
  async function classify(chip: Chip, carrier: Carrier | null) {
    setSaving(keyOf(chip));
    setError(null);
    const res = await fetch(`/api/phone-devices/${chip.device.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [chip.field]: carrier ? `${numberOf(chip)} ${carrier}` : numberOf(chip) }),
    });
    setSaving(null);
    if (res.ok) router.refresh();
    else setError("Não foi possível salvar a operadora.");
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <VivoChips chips={chips} saving={saving} onRemove={(c) => classify(c, null)} />
        <ClaroChips chips={chips} saving={saving} onRemove={(c) => classify(c, null)} />
      </div>

      {error && <p className="field-error">{error}</p>}

      {unknown.length > 0 && (
        <SectionCard icon={CardSim} title="Sem operadora" description="Escolha a operadora para o chip ir para o quadro certo.">
          <ul className="space-y-1.5 p-4">
            {unknown.map((c) => {
              const key = `${c.device.id}-${c.field}`;
              return (
                <li key={key} className="flex flex-wrap items-center gap-2 rounded-lg bg-neutral-50 px-3 py-2 text-sm dark:bg-white/[0.04]">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-neutral-900 dark:text-neutral-100">{c.value}</span>
                    <span className="block text-xs text-neutral-500 dark:text-neutral-400">{holderOf(c.device)} · {c.device.model}</span>
                  </span>
                  {CARRIERS.map((carrier) => (
                    <button key={carrier} type="button" className="btn-secondary btn-sm" disabled={saving === key} onClick={() => classify(c, carrier)}>
                      {carrier}
                    </button>
                  ))}
                </li>
              );
            })}
          </ul>
        </SectionCard>
      )}
    </div>
  );
}
