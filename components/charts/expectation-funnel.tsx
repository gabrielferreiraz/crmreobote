export type FunnelBand = {
  id: string;
  label: string;
  count: number;
  unit?: string;
  /**
   * 0 a 1 — o quanto já foi batido em relação à expectativa DESTA banda
   * (real ÷ esperado, sem passar de 1). `undefined` = banda sempre na cor
   * cheia (o funil de Expectativa é a própria referência, não tem "o quanto
   * já bateu" — só o funil Real leva isso). Quanto mais baixo, mais escura a
   * banda fica (ver `brightness` abaixo) — é a cor que mostra onde o
   * consultor está pecando, não o tamanho da banda.
   */
  ratio?: number;
};

// Afunilamento SEMPRE igual, não importa o número — pedido explícito do
// usuário: "faz mais triângulo, não aja de acordo com os números reais,
// faz por cor". É literalmente um triângulo de cabeça pra baixo (a mesma
// forma geométrica fixa pros dois funis, Expectativa e Real, pra dar pra
// comparar lado a lado); quem representa a performance é o brilho da cor,
// não a largura.
const MIN_WIDTH_PCT = 22;

/**
 * Escurece SÓ o fundo (mistura com preto), nunca com `filter` — `filter`
 * no elemento escurece os FILHOS junto (foi o bug: o texto sumia exatamente
 * nas bandas mais escuras, que são as que mais precisam ser lidas). Mistura
 * de cor de verdade mantém o texto branco sempre legível por cima.
 */
function darken(hex: string, factor: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const mix = (channel: number) => Math.round(channel * factor);
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
}

/** Badge de "X% da meta" — cor muda com a gravidade, não só o fundo do funil. */
function pctBadgeClass(pct: number): string {
  if (pct >= 80) return "bg-emerald-500/20 text-emerald-200";
  if (pct >= 50) return "bg-amber-500/20 text-amber-200";
  return "bg-rose-500/20 text-rose-200";
}

/**
 * Triângulo de cabeça pra baixo de verdade (ver o rascunho original do
 * usuário: Ligações no topo, mais largo, afunila até Venda embaixo). Cada
 * banda é um trapézio via `clip-path`, com largura fixa por posição
 * (`widthAt` abaixo) — a largura de BAIXO de uma banda é sempre igual à de
 * CIMA da próxima, por isso o contorno sai contínuo, sem degrau.
 */
export function ExpectationFunnel({ bands, color }: { bands: FunnelBand[]; color: string }) {
  const n = bands.length;
  function widthAt(i: number): number {
    if (n <= 1) return 100;
    return 100 - (i * (100 - MIN_WIDTH_PCT)) / (n - 1);
  }

  return (
    <div className="flex flex-col">
      {bands.map((band, i) => {
        const topW = widthAt(i);
        // Última banda afunila mais um pouco sozinha (não tem "próxima" pra
        // herdar a largura) — só um acabamento visual, pra fechar em ponta.
        const botW = i < n - 1 ? widthAt(i + 1) : Math.max(6, topW - 14);
        const topInset = (100 - topW) / 2;
        const botInset = (100 - botW) / 2;
        // 0,35..1 — nunca totalmente preto (ponto de referência visual pros
        // dois extremos: 1 = bateu certinho, 0,35 = bem longe da meta).
        const brightness = band.ratio === undefined ? 1 : 0.35 + 0.65 * Math.min(1, Math.max(0, band.ratio));
        const pct = band.ratio !== undefined ? Math.round(Math.min(1, Math.max(0, band.ratio)) * 100) : null;

        return (
          // Fundo e texto em camadas separadas de propósito: o fundo recorta
          // em trapézio (clip-path), mas o texto NUNCA pode ser cortado
          // junto — nas bandas mais estreitas (ex.: Vendas, lá embaixo), o
          // texto é mais largo que o trapézio visível, e cortar junto com
          // o fundo deixava o número ilegível ("0 venda(" sem fechar).
          <div
            key={band.id}
            className="group relative h-24 animate-funnel-band"
            style={{ animationDelay: `${i * 90}ms` }}
          >
            <div
              className={`absolute inset-0 shadow-[inset_0_1px_0_rgba(255,255,255,0.25)] transition-[filter,background-color] duration-300 ease-out group-hover:brightness-110 ${
                i > 0 ? "border-t border-white/15" : ""
              }`}
              style={{
                clipPath: `polygon(${topInset}% 0%, ${100 - topInset}% 0%, ${100 - botInset}% 100%, ${botInset}% 100%)`,
                backgroundImage: `linear-gradient(180deg, rgba(255,255,255,0.14), rgba(255,255,255,0) 55%)`,
                backgroundColor: darken(color, brightness),
              }}
            />
            <div className="relative flex h-full items-center justify-center px-3 text-center text-white transition-transform duration-300 ease-out group-hover:scale-[1.03]">
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-white/90">{band.label}</p>
                <p className="text-xl leading-tight font-bold tabular-nums text-white">
                  {band.count.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}
                  {band.unit ? <span className="ml-1 text-xs font-medium text-white/80">{band.unit}</span> : null}
                </p>
                {pct !== null && (
                  <span className={`mt-1 inline-block rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${pctBadgeClass(pct)}`}>
                    {pct}% da meta
                  </span>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
