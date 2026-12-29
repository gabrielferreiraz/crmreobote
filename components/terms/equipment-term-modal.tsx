"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, Loader2, PenLine } from "lucide-react";
import { EquipmentTermDocument, EQUIPMENT_TERM_TITLE, type TermDevice } from "@/lib/terms/equipment-term";

export function EquipmentTermModal({ name, dateLabel, devices }: { name: string; dateLabel: string; devices: TermDevice[] }) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const firstName = name.trim().split(/\s+/)[0] || "";

  async function accept() {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/terms/equipment/accept", { method: "POST" });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error ?? "Não foi possível registrar a assinatura. Tente novamente.");
        setLoading(false);
        return;
      }
      // O servidor relê o aceite do banco e passa a renderizar o dashboard.
      router.refresh();
    } catch {
      setError("Falha de conexão. Tente novamente.");
      setLoading(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="equipment-term-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-6"
    >
      <div className="flex max-h-full w-full max-w-4xl flex-col overflow-hidden rounded-lg border border-neutral-200 bg-white shadow-xl dark:border-neutral-800 dark:bg-neutral-900">
        <div className="flex items-start gap-3 border-b border-neutral-200 p-5 dark:border-neutral-800">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-light text-brand">
            <FileText className="h-5 w-5" strokeWidth={2} />
          </div>
          <div>
            <h2 id="equipment-term-title" className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
              {EQUIPMENT_TERM_TITLE}
            </h2>
            <p className="mt-0.5 text-xs text-neutral-500">
              {firstName ? `${firstName}, leia` : "Leia"} o documento até o fim para continuar.
            </p>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto bg-neutral-200 p-3 sm:p-6 dark:bg-neutral-800">
          <EquipmentTermDocument name={name} dateLabel={dateLabel} devices={devices} />
        </div>

        <div className="border-t border-neutral-200 p-4 dark:border-neutral-800">
          {error && (
            <p role="alert" className="mb-3 rounded-md border border-red-200 bg-red-50 p-2.5 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
              {error}
            </p>
          )}
          <button type="button" onClick={accept} disabled={loading} className="btn-primary flex w-full justify-center py-2.5">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <PenLine className="h-4 w-4" />}
            {loading ? "Assinando…" : "Assinar digitalmente"}
          </button>
        </div>
      </div>
    </div>
  );
}
