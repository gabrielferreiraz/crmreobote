"use client";

import { useEffect, useState } from "react";
import { TvView } from "../tv/tv-view";
import { TvRankingView } from "../tv/ranking-view";
import type { getTvMetrics, getTvRanking } from "@/lib/tv-dashboard";

// Quanto tempo cada tela fica à vista antes de passar pra outra.
const PODIUM_VISIBLE_MS = 2 * 60 * 1000;
const RANKING_VISIBLE_MS = 3 * 60 * 1000;

type Screen = "podium" | "ranking";

/**
 * TV rotativa: alterna o painel com o pódio (2 min) e o Ranking do mês completo
 * (3 min). Só quem está logado como Dono/Gerente chega aqui (ver page.tsx).
 *
 * As duas telas ficam sempre montadas e só uma aparece (`hidden` na outra): se
 * fossem desmontadas a cada troca, cada uma voltaria aos dados do carregamento
 * inicial e perderia a rotação/estado. Montadas, elas seguem se atualizando
 * sozinhas mesmo escondidas.
 */
export function TvRotativoView({
  initialMetrics,
  initialRanking,
  rankingCode,
}: {
  initialMetrics: Awaited<ReturnType<typeof getTvMetrics>>;
  initialRanking: Awaited<ReturnType<typeof getTvRanking>>;
  /** Link público (/tv-rotativo/CÓDIGO): código do Ranking. Ausente = versão de quem está logado. */
  rankingCode?: string;
}) {
  const [screen, setScreen] = useState<Screen>("podium");

  // Um timer por vez: agenda a próxima troca e o cleanup cancela se a tela mudar.
  useEffect(() => {
    const delay = screen === "podium" ? PODIUM_VISIBLE_MS : RANKING_VISIBLE_MS;
    const timer = setTimeout(() => setScreen((s) => (s === "podium" ? "ranking" : "podium")), delay);
    return () => clearTimeout(timer);
  }, [screen]);

  return (
    <>
      <div className={screen === "podium" ? "h-full w-full" : "hidden"}>
        <TvView initialMetrics={initialMetrics} rankingCode={rankingCode} />
      </div>
      <div className={screen === "ranking" ? "h-full w-full" : "hidden"}>
        <TvRankingView initialData={initialRanking} publicCode={rankingCode} />
      </div>
    </>
  );
}
