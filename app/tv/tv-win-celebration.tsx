"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Handshake, PartyPopper } from "lucide-react";
import { CountUpValue } from "@/components/count-up-value";
import { formatCurrencyCompact } from "@/lib/format";

// Tempo total na tela / quanto antes do fim começa a desvanecer — dá pra
// perceber o card e o valor subindo com folga sem travar a TV numa
// comemoração longa demais. Era 7000 — relatado que o pessoal "quase não
// está vendo" a comemoração (a TV roda sem interação nenhuma, então ela só
// tem esse tempo pra ser notada por quem está de relance na sala); subido
// pra dar bem mais folga sem virar a coisa mais importante da tela por
// tempo demais (a cada ~30s de poll ainda dá espaço de sobra pra próxima
// venda, ver comentário de tv-view.tsx sobre o intervalo).
const VISIBLE_MS = 12000;
const EXIT_MS = 500;

// Voo da foto até o card "Última venda" — em vez da foto só desaparecer
// junto com o resto da comemoração, ela viaja de verdade da posição do card
// (centro da tela) até a posição REAL do avatar em tv-view.tsx
// (#tv-last-sale-avatar), medida em tempo real via getBoundingClientRect().
// Não dá pra usar um ponto fixo em % pra esse destino: a posição desse
// card não é fixa, depende de quais widgets estão ligados acima dele e da
// largura fluida do painel. Termina a viagem com folga antes do resto da
// comemoração começar a desvanecer (FLIGHT_START_MS termina bem antes de
// VISIBLE_MS - EXIT_MS), senão o clone voador ia ficar competindo com o
// fade geral do overlay. Se o widget "Última venda" estiver desligado nas
// configurações da TV, o elemento alvo simplesmente não existe no DOM — a
// viagem é pulada e a foto só desvanece junto com o card, como antes.
const FLIGHT_DURATION_MS = 700;
const FLIGHT_START_MS = VISIBLE_MS - 1500;

// Confete no lugar dos fogos de artifício (fireworks-js) — a lib desenhava
// física de partícula de verdade em canvas (rastro com brilho, explosão,
// gravidade) e a TV física não estava aguentando o tanto de canvas
// simultâneo (placa de vídeo fraca, ver relato: "os fogos a TV não está
// aguentando"). Confete é só `<span>` com CSS `transform`/`opacity`
// animados (mesma técnica de components/confetti-burst.tsx, que já
// funciona bem numa tela comum) — sem canvas, sem cálculo de física por
// frame, ordens de grandeza mais leve pro hardware.
//
// Mais partículas (70) e delay espalhado (não só os ~0,15s do confete
// "rápido" de components/confetti-burst.tsx) — aqui o confete precisa
// preencher boa parte da comemoração inteira (ver VISIBLE_MS acima), não só
// um instante; sem isso ia cair tudo de uma vez no começo e sobrar tela
// vazia no resto. Delay máximo escalado junto com VISIBLE_MS (era 4,5s pros
// 7s antigos, mesma proporção ~64% aqui) — sempre um pouco antes do fim pra
// nenhuma partícula nascer bem na hora que o fade (`leaving`) já começou.
// Cores douradas/âmbar de propósito — mesma linguagem visual do resto da
// comemoração (borda/halo/texto âmbar do card), não confete multicolorido
// genérico.
const CONFETTI_COUNT = 70;
const CONFETTI_COLORS = ["#fbbf24", "#f59e0b", "#fde047", "#fff7cc", "#eab308", "#ffffff"];
const CONFETTI_MAX_DELAY_S = 7.5;

type ConfettiParticle = {
  id: number;
  left: number;
  delay: number;
  duration: number;
  drift: number;
  rotate: number;
  size: number;
  color: string;
  shape: "rect" | "circle";
};

function makeConfettiParticles(): ConfettiParticle[] {
  return Array.from({ length: CONFETTI_COUNT }, (_, i) => ({
    id: i,
    left: Math.random() * 100,
    delay: Math.random() * CONFETTI_MAX_DELAY_S,
    duration: 2.2 + Math.random() * 2,
    drift: (Math.random() - 0.5) * 220,
    rotate: (Math.random() - 0.5) * 900,
    size: 6 + Math.random() * 7,
    color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
    shape: Math.random() > 0.5 ? "rect" : "circle",
  }));
}

export type WinSeller = { id: string; name: string; image: string | null; percent: number; value: number };
/** `sellers` = quem vendeu, principal primeiro. Mais de um = venda em conjunto (negócio dividido). */
export type WinSale = { id: string; name: string; image: string | null; value: number; sellers: WinSeller[] };

function firstName(name: string) {
  return name.trim().split(/\s+/)[0] || name;
}

/** "Ana & Bruno" pra dupla (nome completo cabe); "Ana, Bruno e Carla" pra três ou mais. */
function jointNames(sellers: WinSeller[]) {
  if (sellers.length === 2) return `${sellers[0].name} & ${sellers[1].name}`;
  const names = sellers.map((s) => firstName(s.name));
  return `${names.slice(0, -1).join(", ")} e ${names[names.length - 1]}`;
}

/**
 * Comemoração em tela cheia quando um negócio vira Ganho — tv-view.tsx
 * dispara isso comparando o id da última venda entre um refresh de 30s e o
 * outro (nunca no 1º carregamento da página, só numa venda nova de
 * verdade). Confete + foto/nome do consultor + valor subindo, some sozinha
 * depois de alguns segundos — é uma TV sem interação, ninguém vai fechar
 * isso clicando em algo.
 *
 * Era fogos de artifício de verdade (lib fireworks-js, física de partícula
 * em canvas) — trocado por confete em CSS puro (ver CONFETTI_* acima)
 * porque a TV física não estava aguentando o canvas: "os fogos a TV não
 * está aguentando, acho que a placa gráfica não tanka". Confete tem o mesmo
 * espírito de comemoração sem pesar no hardware — só `<span>`
 * transform/opacity, nada de canvas nem cálculo de física por frame.
 *
 * A foto do consultor não só desvanece no fim: ela literalmente voa do card
 * até "pousar" no avatar do card "Última venda" do painel de métricas (ver
 * FLIGHT_* acima) — técnica FLIP (First-Last-Invert-Play), com origem e
 * destino medidos de verdade via getBoundingClientRect() no momento do voo,
 * nunca em posição estimada (o card de destino não tem posição fixa na
 * tela).
 *
 * VENDA EM CONJUNTO (negócio dividido entre responsáveis, ver
 * lib/deals/split.ts): animação própria. Em vez de uma foto girando, as
 * fotos de quem vendeu entram pelos dois lados e se encontram no meio (com
 * um anel de impacto), o título vira "Venda em conjunto", e embaixo do valor
 * cheio aparece a parte de cada um. No fim, cada foto voa pro seu próprio
 * avatar do card "Última venda". Tudo em CSS (transform/opacity), como o resto.
 */
export function TvWinCelebration({ sale, onDone }: { sale: WinSale; onDone: () => void }) {
  const [leaving, setLeaving] = useState(false);
  // Gerado uma vez por comemoração (lazy init) — cada venda nova remonta
  // este componente inteiro (ver `key={celebration.id}` em tv-view.tsx),
  // então não precisa regenerar em nenhum outro momento.
  const [confetti] = useState(makeConfettiParticles);

  const sellers: WinSeller[] =
    sale.sellers.length > 0
      ? sale.sellers
      : [{ id: sale.id, name: sale.name, image: sale.image, percent: 100, value: sale.value }];
  const joint = sellers.length > 1;
  // Dupla usa a foto grande; com mais gente as fotos encolhem pra caber lado a lado.
  const photoScale = sellers.length <= 2 ? 1 : sellers.length <= 4 ? 0.8 : 0.65;
  const photoSize = `calc(var(--tv-avatar-lg) * ${photoScale})`;

  // Origem/destino do voo de cada foto, medidos de verdade em pixel
  // (getBoundingClientRect) no momento em que a viagem começa — nunca
  // estimado. `launched` esconde as fotos originais do card pelo resto da
  // vida do componente assim que os clones nascem (evita a foto aparecer em
  // dois lugares ao mesmo tempo); `landed` controla se os clones estão
  // parados na origem (recém criados, sem transição ainda) ou animando pro
  // destino.
  const [flights, setFlights] = useState<{ from: DOMRect; to: DOMRect; seller: WinSeller }[] | null>(null);
  const [landed, setLanded] = useState(false);
  const [launched, setLaunched] = useState(false);
  const photoRefs = useRef<(HTMLElement | null)[]>([]);

  useEffect(() => {
    let landTimer: ReturnType<typeof setTimeout> | undefined;

    const flightTimer = setTimeout(() => {
      // Um avatar por vendedor no card "Última venda" (ver tv-view.tsx). Widget
      // desligado, ou card mostrando outra coisa: sem viagem, some com o resto.
      const targets = Array.from(document.querySelectorAll<HTMLElement>("[data-tv-last-sale-avatar]"));
      if (targets.length === 0) return;
      const next = sellers.flatMap((seller, i) => {
        const source = photoRefs.current[i];
        const target = targets[Math.min(i, targets.length - 1)];
        return source ? [{ from: source.getBoundingClientRect(), to: target.getBoundingClientRect(), seller }] : [];
      });
      if (next.length === 0) return;
      setFlights(next);
      setLaunched(true);
      // Dois rAF em sequência: garante que o navegador pinta o clone parado
      // na ORIGEM (sem transição) antes de aplicar o destino com transição —
      // com um só, às vezes cai no mesmo frame do 1º paint e o navegador
      // "pula" a origem direto, sem animar nada.
      requestAnimationFrame(() => {
        requestAnimationFrame(() => setLanded(true));
      });
      landTimer = setTimeout(() => setFlights(null), FLIGHT_DURATION_MS + 100);
    }, FLIGHT_START_MS);

    const leaveTimer = setTimeout(() => setLeaving(true), VISIBLE_MS - EXIT_MS);
    const doneTimer = setTimeout(onDone, VISIBLE_MS);
    return () => {
      clearTimeout(flightTimer);
      clearTimeout(landTimer);
      clearTimeout(leaveTimer);
      clearTimeout(doneTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const photo = (seller: WinSeller, index: number, className: string) =>
    seller.image ? (
      <img
        ref={(el) => {
          photoRefs.current[index] = el;
        }}
        src={seller.image}
        alt={seller.name}
        className={`${className} relative rounded-full border-4 border-amber-400 object-cover shadow-xl`}
        style={{ width: photoSize, height: photoSize }}
      />
    ) : (
      <div
        ref={(el) => {
          photoRefs.current[index] = el;
        }}
        className={`${className} relative flex items-center justify-center rounded-full border-4 border-amber-400 bg-neutral-800 font-semibold text-white shadow-xl text-[length:var(--tv-text-value-lg)]`}
        style={{ width: photoSize, height: photoSize }}
      >
        {seller.name.charAt(0)}
      </div>
    );

  return (
    <>
    <div
      className={`pointer-events-none fixed inset-0 z-[200] flex items-center justify-center overflow-hidden transition-opacity duration-500 ${
        leaving ? "opacity-0" : "opacity-100"
      }`}
    >
      {/* Escurece um pouco + glow dourado atrás do card — dá contraste pro
          confete/card sem apagar o resto da TV, ainda dá pra perceber o
          carrossel continuando atrás. */}
      <div className="absolute inset-0 bg-black/55" />
      <div
        className="absolute rounded-full opacity-70 blur-3xl"
        style={{
          width: "clamp(320px, 32cqw, 640px)",
          height: "clamp(320px, 32cqw, 640px)",
          background: "radial-gradient(circle, rgba(251,191,36,0.35), transparent 70%)",
        }}
      />

      {/* Confete — ver CONFETTI_* acima pra explicação da troca. Só
          `<span>` com transform/opacity animados via CSS (mesmo
          @keyframes confetti-fall de components/confetti-burst.tsx,
          definido em globals.css), nada de canvas.

          `opacity: 0` FORA da animação (propriedade estática no style, não
          dentro do keyframe) é o que esconde cada partícula durante o
          próprio `delay` — o keyframe `confetti-fall` começa em
          `opacity: 1` (correto pro confete RÁPIDO de confetti-burst.tsx,
          delay de ~0,15s, onde ficar visível "parado" um instante nem dá
          tempo de notar), mas aqui o delay vai até 4,5s (CONFETTI_MAX_DELAY_S)
          — sem isso, cada partícula ficava vários segundos plantada e
          visível no topo da tela ANTES do delay acabar (só depois de
          `delay`s a animação realmente começa a rodar; até lá, sem
          `animation-fill-mode: backwards`, o elemento usa o CSS estático
          normal, não o keyframe) — era exatamente o "confete grudado em
          cima" relatado. Com `opacity: 0` estático, a partícula fica
          invisível até o instante em que a animação liga de verdade (o
          valor animado, opacity:1 do `from`, assume o lugar do estático
          assim que a animação passa a rodar), aí sim aparece já caindo. */}
      <div className="absolute inset-0 overflow-hidden">
        {confetti.map((p) => (
          <span
            key={p.id}
            className="absolute top-0"
            style={
              {
                left: `${p.left}%`,
                width: p.size,
                height: p.shape === "rect" ? p.size * 2.2 : p.size,
                backgroundColor: p.color,
                borderRadius: p.shape === "circle" ? "9999px" : "1px",
                opacity: 0,
                animation: `confetti-fall ${p.duration}s cubic-bezier(0.25, 0.46, 0.45, 0.94) ${p.delay}s forwards`,
                "--drift": `${p.drift}px`,
                "--rotate": `${p.rotate}deg`,
              } as React.CSSProperties
            }
          />
        ))}
      </div>

      <div
        className={`relative flex flex-col items-center gap-3 rounded-[var(--tv-radius-lg)] border border-white/10 bg-neutral-900/85 text-center shadow-2xl backdrop-blur-xl ${
          leaving ? "" : "animate-tv-win-in"
        }`}
        style={{ padding: "calc(var(--tv-card-py) * 2.3) calc(var(--tv-card-px) * 2.6)" }}
      >
        {joint ? (
          // Venda em conjunto: as fotos entram pelos dois lados (pares pela
          // esquerda, ímpares pela direita) e se encontram no meio, com um anel
          // de impacto na hora do encontro. Depois ficam balançando de leve,
          // em contratempo. `launched` some com elas quando os clones voadores
          // nascem.
          <div
            className="relative mb-2 flex items-center justify-center transition-opacity duration-150"
            style={{ opacity: launched ? 0 : 1 }}
          >
            <span className="animate-tv-glow-pulse absolute inset-0 -m-4 rounded-full bg-amber-400/40 blur-2xl" />
            <span
              className="animate-tv-duo-impact absolute rounded-full border-4 border-amber-300"
              style={{ width: photoSize, height: photoSize }}
            />
            {sellers.map((seller, i) => (
              <div
                key={seller.id}
                className={`relative ${i % 2 === 0 ? "animate-tv-duo-in-left" : "animate-tv-duo-in-right"}`}
                style={{
                  marginLeft: i > 0 ? `calc(${photoSize} * -0.16)` : 0,
                  zIndex: sellers.length - i,
                }}
              >
                {photo(seller, i, "")}
              </div>
            ))}
          </div>
        ) : (
          <div
            className="relative mb-2 transition-opacity duration-150"
            style={{ perspective: "800px", opacity: launched ? 0 : 1 }}
          >
            <span className="animate-tv-glow-pulse absolute inset-0 -m-4 rounded-full bg-amber-400/40 blur-2xl" />
            {/* A própria foto gira no eixo Y dentro da moldura redonda que já
                tem — só nesse instante mesmo, o próprio ciclo de vida deste
                componente (monta/some em ~7s) já garante isso. `perspective`
                precisa estar no PAI (acima), não no elemento que gira.
                `launched` some com ela assim que o clone voador (mais abaixo)
                nasce, pra nunca mostrar a foto em dois lugares ao mesmo tempo. */}
            {photo(sellers[0], 0, "animate-tv-photo-spin")}
          </div>
        )}

        <div className="flex items-center gap-2 text-amber-400">
          {joint ? (
            <Handshake className="shrink-0" style={{ width: "var(--tv-icon-md)", height: "var(--tv-icon-md)" }} strokeWidth={2} />
          ) : (
            <PartyPopper className="shrink-0" style={{ width: "var(--tv-icon-md)", height: "var(--tv-icon-md)" }} strokeWidth={2} />
          )}
          <p className="font-semibold tracking-[0.2em] uppercase text-[length:var(--tv-text-label)]">
            {joint ? "Venda em conjunto" : "Nova venda fechada"}
          </p>
          <PartyPopper
            className="-scale-x-100 shrink-0"
            style={{ width: "var(--tv-icon-md)", height: "var(--tv-icon-md)" }}
            strokeWidth={2}
          />
        </div>

        <p className="font-bold text-white text-[length:var(--tv-text-value-lg)]">
          {joint ? jointNames(sellers) : sellers[0].name}
        </p>

        <p className="font-extrabold tabular-nums text-amber-400 text-[length:var(--tv-text-hero)]">
          <CountUpValue value={sale.value} format="currency" />
        </p>

        {/* A parte de cada um — a mesma conta que entra no Ranking do mês. */}
        {joint && (
          <div className="flex flex-wrap items-center justify-center" style={{ gap: "calc(var(--tv-gap) * 0.5)" }}>
            {sellers.map((seller, i) => (
              <div
                key={seller.id}
                className="animate-tv-duo-share flex items-baseline gap-2 rounded-full border border-amber-400/30 bg-amber-400/10 px-4 py-1"
                style={{ animationDelay: `${1.1 + i * 0.25}s` }}
              >
                <span className="font-semibold text-white text-[length:var(--tv-text-name)]">{firstName(seller.name)}</span>
                <span className="font-bold tabular-nums text-amber-300 text-[length:var(--tv-text-name)]">{seller.percent}%</span>
                <span className="tabular-nums text-neutral-300 text-[length:var(--tv-text-label)]">
                  {formatCurrencyCompact(seller.value)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>

    {/* Clones voadores (um por foto) — portal direto pro body (não pro <div>
        acima) pra ficar num sistema de coordenadas de viewport puro, igual o
        que getBoundingClientRect() devolve, sem herdar o flex/overflow do
        overlay. z-index mais alto que o overlay (z-[200]) garante que aparecem
        por cima de confete/card/tudo durante o voo. 1º render ficam parados na
        origem sem transição (`landed` ainda false); no render seguinte (2 rAF
        depois) pulam pra transição + posição de destino — é a técnica FLIP
        (First-Last-Invert-Play). Depois de aterrissar, somem (ver landTimer no
        efeito acima): os avatares de verdade no card "Última venda" já estão
        lá, com as mesmas imagens, desde antes do voo começar. */}
    {flights &&
      createPortal(
        flights.map((flight) => (
          <div
            key={flight.seller.id}
            className="pointer-events-none fixed z-[210] overflow-hidden rounded-full border-4 border-amber-400 shadow-2xl"
            style={{
              left: landed ? flight.to.left : flight.from.left,
              top: landed ? flight.to.top : flight.from.top,
              width: landed ? flight.to.width : flight.from.width,
              height: landed ? flight.to.height : flight.from.height,
              transition: landed
                ? `left ${FLIGHT_DURATION_MS}ms cubic-bezier(0.4,0,0.2,1), top ${FLIGHT_DURATION_MS}ms cubic-bezier(0.4,0,0.2,1), width ${FLIGHT_DURATION_MS}ms cubic-bezier(0.4,0,0.2,1), height ${FLIGHT_DURATION_MS}ms cubic-bezier(0.4,0,0.2,1)`
                : "none",
            }}
          >
            {flight.seller.image ? (
              <img src={flight.seller.image} alt={flight.seller.name} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-neutral-800 font-semibold text-white text-[length:var(--tv-text-value-lg)]">
                {flight.seller.name.charAt(0)}
              </div>
            )}
          </div>
        )),
        document.body
      )}
    </>
  );
}
