"use client";

import { useCallback } from "react";
import { useRouter } from "next/navigation";

/**
 * Aviso "algo foi salvo" dentro da mesma aba.
 *
 * router.refresh() só recarrega o que veio do servidor pela página. O painel
 * do negócio no Kanban expandido (components/deals/deal-panel.tsx) busca os
 * dados por conta própria, então precisa deste aviso para recarregar junto —
 * senão uma nota registrada ali só apareceria ao reabrir o negócio.
 */
export const DATA_CHANGED_EVENT = "crm:data-changed";

export function notifyDataChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(DATA_CHANGED_EVENT));
}

/** router.refresh() + aviso para quem busca dados por conta própria. */
export function useRefreshData() {
  const router = useRouter();
  return useCallback(() => {
    router.refresh();
    notifyDataChanged();
  }, [router]);
}
