"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";

/**
 * "Exportar Excel": leva os filtros que estão no endereço (os mesmos que a tela
 * está usando) mais o que só existe na tela (`extra`, ex.: a busca digitada).
 */
export function ExportButton({
  endpoint,
  extra,
  label = "Exportar Excel",
  className = "btn-secondary btn-sm",
}: {
  endpoint: string;
  extra?: Record<string, string>;
  label?: string;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    setBusy(true);
    setError(null);
    try {
      const params = new URLSearchParams(window.location.search);
      for (const [key, value] of Object.entries(extra ?? {})) {
        if (value) params.set(key, value);
      }
      const response = await fetch(`${endpoint}${params.size ? `?${params}` : ""}`);
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? "Não foi possível gerar o arquivo. Tente de novo.");
      }
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? "relatorio.xlsx";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível gerar o arquivo. Tente de novo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-end gap-1">
      <button type="button" onClick={download} disabled={busy} className={className}>
        {busy ? (
          <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
        ) : (
          <Download className="h-4 w-4" strokeWidth={2} />
        )}
        {busy ? "Gerando…" : label}
      </button>
      {error && (
        <span role="alert" className="text-xs text-red-600 dark:text-red-400">
          {error}
        </span>
      )}
    </span>
  );
}
