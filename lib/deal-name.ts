import { getBrazilParts } from "@/lib/timezone";

/**
 * "MM/AA - Cliente FONTE". O mês/ano vem do calendário de Campo Grande: o
 * servidor roda em UTC e, com getters locais, o negócio criado no último dia
 * do mês depois das 20h de MS nascia com o mês seguinte no nome.
 */
export function buildDealName(contactName: string, source?: string | null) {
  const { year, month } = getBrazilParts(new Date());
  const mm = String(month + 1).padStart(2, "0");
  const yy = String(year).slice(-2);
  const suffix = source ? ` ${source.toUpperCase()}` : "";
  return `${mm}/${yy} - ${contactName}${suffix}`;
}

/**
 * Separa o nome do negócio (como veio de `buildDealName`) da origem que foi
 * grudada no fim em CAIXA ALTA — pra mostrar num cardzinho ao lado em vez de
 * dentro do título. Acha o fim do nome do contato dentro do nome do negócio
 * e trata o restante como origem; se não achar (nome editado à mão, contato
 * renomeado depois), devolve o nome inteiro sem origem — sem erro, só sem o
 * cardzinho.
 *
 * Checagem contra os ~124 mil negócios reais (12/2026) mostrou nomes bem
 * mais antigos que `buildDealName`, com sufixo colado sem espaço e em caixa
 * mista (ex.: "...GOMES/ESPs", "...SILVA/sdrs") — nada a ver com origem de
 * lead. Por isso só vira cardzinho quando bate com a MESMA regra que
 * `buildDealName` usa pra gravar: um único espaço antes do sufixo, e o
 * sufixo já inteiramente maiúsculo (ou seja, é resultado de
 * `.toUpperCase()`, não texto digitado à mão em caixa mista/baixa).
 */
export function splitDealTitle(dealName: string, contactName: string): { title: string; origin: string | null } {
  const idx = dealName.indexOf(contactName);
  if (idx === -1 || !contactName) return { title: dealName, origin: null };
  const titleEnd = idx + contactName.length;
  if (dealName[titleEnd] !== " ") return { title: dealName, origin: null };
  const title = dealName.slice(0, titleEnd);
  const rest = dealName.slice(titleEnd + 1).trim();
  if (!rest || rest.toUpperCase() !== rest || rest.toLowerCase() === rest) {
    return { title: dealName, origin: null };
  }
  const origin = rest
    .toLowerCase()
    .split(" ")
    .map((w) => (w.length ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(" ");
  return { title, origin };
}
