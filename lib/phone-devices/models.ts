/**
 * Modelos de celular conhecidos. O nome canônico é o que agrupa os aparelhos
 * no mesmo cartão em Celulares e Tablets (o agrupamento compara o texto
 * exato), por isso qualquer modelo digitado passa por `canonicalModel`.
 * Para um modelo novo entrar na lista, basta acrescentar uma linha aqui.
 */
export const PHONE_MODELS = ["Galaxy A06s", "Realme Note 50", "Realme Note 60", "Realme Note 60x"] as const;

/** Letras e números minúsculos; "o" entre letra e número vira zero ("AO6s" → "a06s"). */
function key(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .replace(/(?<=[a-z])o(?=\d)/g, "0");
}

const WITHOUT_BRAND = /^(galaxy|samsung|realme)/;

const INDEX = new Map<string, string>();
for (const m of PHONE_MODELS) {
  const k = key(m);
  INDEX.set(k, m);
  INDEX.set(k.replace(WITHOUT_BRAND, ""), m);
}

/** Devolve o nome oficial se o texto for um modelo da lista; senão, o texto limpo. */
export function canonicalModel(raw: string): string {
  const clean = raw.trim().replace(/\s+/g, " ");
  if (!clean) return clean;
  const k = key(clean);
  return INDEX.get(k) ?? INDEX.get(k.replace(WITHOUT_BRAND, "")) ?? clean;
}
