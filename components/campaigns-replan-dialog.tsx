"use client";

import { useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { requestJson } from "@/lib/client-request";
import type { ReplanSummary } from "@/lib/campaigns/plan-db";

/** A fila ouve este evento pra se atualizar depois de um recálculo feito em outro canto da página. */
export const REPLANNED_EVENT = "campaign-replanned";

const fmt = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Campo_Grande", weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const when = (iso: string | null) => (iso ? fmt.format(new Date(iso)) : "—");

function describe(s: ReplanSummary): string {
  if (s.pending === 0) return "Não há ninguém na fila para remarcar.";
  if (!s.firstAt) return "A campanha não tem dia, horário ou limite válido para enviar.";
  const parts = [
    `${s.fitted} contato${s.fitted === 1 ? "" : "s"} de ${when(s.firstAt)} até ${when(s.lastAt)}`,
    s.averageMinutes !== null ? `, um a cada ${s.averageMinutes} min em média` : "",
    ".",
  ];
  const rest = s.pending - s.fitted;
  if (rest > 0) parts.push(` ${rest} não ${rest === 1 ? "cabe" : "cabem"} nesse dia e ${rest === 1 ? "vai" : "vão"} para os próximos.`);
  return parts.join("");
}

/**
 * Mostra como ficariam os horários e só grava se a pessoa mandar.
 * `onlyIfPlanned`: depois de um "Enviar agora", campanha sem horários marcados não pergunta nada.
 */
export function ReplanDialog({ campaignId, onlyIfPlanned = false, onClose }: { campaignId: string; onlyIfPlanned?: boolean; onClose: () => void }) {
  const [summary, setSummary] = useState<ReplanSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const endpoint = `/api/campaigns/${campaignId}/queue`;

  useEffect(() => {
    let alive = true;
    void (async () => {
      const res = await requestJson<ReplanSummary>(endpoint, { method: "POST", json: { action: "replan-preview" } }, { silent: true });
      if (!alive) return;
      if (!res.ok) return setError(res.error ?? "Não foi possível calcular os horários.");
      if (onlyIfPlanned && (!res.data.planned || res.data.pending === 0)) return onClose();
      setSummary(res.data);
    })();
    return () => {
      alive = false;
    };
    // Calcula uma vez, ao abrir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint]);

  if (onlyIfPlanned && !summary && !error) return null;

  async function apply() {
    const res = await requestJson(endpoint, { method: "POST", json: { action: "replan" } }, { silent: true });
    if (!res.ok) return setError(res.error ?? "Não foi possível recalcular.");
    window.dispatchEvent(new Event(REPLANNED_EVENT));
    onClose();
  }

  return (
    <ConfirmDialog
      title="Recalcular horários?"
      description={summary ? describe(summary) : error ? undefined : "Calculando…"}
      error={error}
      confirmLabel="Recalcular"
      closeLabel="Manter como está"
      hideConfirm={!summary || summary.pending === 0 || !summary.firstAt}
      danger={false}
      onConfirm={apply}
      onClose={onClose}
    />
  );
}
