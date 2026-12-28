/**
 * Atalhos de período e nome automático do negócio seguem o calendário de
 * Campo Grande (UTC-4), nunca o fuso da máquina. O servidor roda em UTC: das
 * 20h à meia-noite de MS ele já está no dia seguinte.
 *
 * Rodar: npx tsx --test scripts/test-date-ranges.ts
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { buildListQuickRanges, buildQuickRanges } from "@/lib/date-ranges";
import { buildDealName, splitDealTitle } from "@/lib/deal-name";

function at(iso: string, fn: () => void) {
  mock.timers.enable({ apis: ["Date"], now: new Date(iso) });
  try {
    fn();
  } finally {
    mock.timers.reset();
  }
}

const range = (key: string) => buildQuickRanges().find((q) => q.key === key)!.range();
const listRange = (key: string) => buildListQuickRanges().find((q) => q.key === key)!.range();

test("30/11 às 22h em MS (01/12 02:00 UTC): 'Este mês' ainda é novembro", () => {
  at("2026-12-01T02:00:00Z", () => {
    assert.deepEqual(range("this-month"), { from: "2026-11-01", to: "2026-11-30" });
    assert.deepEqual(range("last-month"), { from: "2026-10-01", to: "2026-10-31" });
    assert.deepEqual(listRange("today"), { from: "2026-11-30", to: "2026-11-30" });
  });
});

test("31/12 às 23h em MS: 'Este ano' ainda é o ano que termina", () => {
  at("2027-01-01T03:00:00Z", () => {
    assert.deepEqual(range("this-year"), { from: "2026-01-01", to: "2026-12-31" });
    assert.deepEqual(range("this-month"), { from: "2026-12-01", to: "2026-12-31" });
  });
});

test("meses para trás atravessam o ano e respeitam fevereiro bissexto", () => {
  at("2028-04-15T15:00:00Z", () => {
    assert.deepEqual(range("2-months-ago"), { from: "2028-02-01", to: "2028-02-29" });
  });
  at("2027-01-10T15:00:00Z", () => {
    assert.deepEqual(range("3-months-ago"), { from: "2026-10-01", to: "2026-10-31" });
  });
});

test("1º do mês às 00h30 em MS já é o mês novo", () => {
  at("2026-12-01T04:30:00Z", () => {
    assert.deepEqual(range("this-month"), { from: "2026-12-01", to: "2026-12-31" });
  });
});

test("nome do negócio criado no último dia do mês à noite leva o mês certo", () => {
  at("2026-12-01T02:00:00Z", () => {
    assert.equal(buildDealName("Maria", "site"), "11/26 - Maria SITE");
  });
  at("2027-01-01T03:59:00Z", () => {
    assert.equal(buildDealName("João"), "12/26 - João");
  });
  at("2027-01-01T04:00:00Z", () => {
    assert.equal(buildDealName("João"), "01/27 - João");
  });
});

test("splitDealTitle separa a origem gravada no nome (negócio antigo ou novo)", () => {
  const name = buildDealName("Maria", "proprio"); // "MM/AA - Maria PROPRIO"
  assert.deepEqual(splitDealTitle(name, "Maria"), { title: name.replace(" PROPRIO", ""), origin: "Proprio" });
});

test("splitDealTitle: sem origem cadastrada devolve o nome inteiro, sem cardzinho", () => {
  const name = buildDealName("João");
  assert.deepEqual(splitDealTitle(name, "João"), { title: name, origin: null });
});

test("splitDealTitle: origem composta por mais de uma palavra vira Title Case", () => {
  const name = buildDealName("Ana", "facebook ads");
  assert.deepEqual(splitDealTitle(name, "Ana"), { title: name.replace(" FACEBOOK ADS", ""), origin: "Facebook Ads" });
});

test("splitDealTitle: nome editado à mão (não bate mais com o contato) devolve o nome inteiro sem origem", () => {
  const edited = "Negócio renomeado pelo consultor";
  assert.deepEqual(splitDealTitle(edited, "Maria"), { title: edited, origin: null });
});

test("splitDealTitle: nome vazio ou contato sem nome não quebra", () => {
  assert.deepEqual(splitDealTitle("", "Maria"), { title: "", origin: null });
  assert.deepEqual(splitDealTitle("12/26 - Maria PROPRIO", ""), { title: "12/26 - Maria PROPRIO", origin: null });
});

test("splitDealTitle: formato legado (sufixo colado, sem espaço, caixa mista) não gera cardzinho", () => {
  // Achado checando o banco real: negócios antigos como
  // "07/25 - RB - AUTO - ANGELO CRISTIANO GOMES/ESPs" não vieram de
  // buildDealName (sem espaço antes do sufixo, "ESPs" não é .toUpperCase()).
  const legacy = "07/25 - RB - AUTO - ANGELO CRISTIANO GOMES/ESPs";
  assert.deepEqual(splitDealTitle(legacy, "ANGELO CRISTIANO GOMES"), { title: legacy, origin: null });
});

test("splitDealTitle: sufixo puramente numérico/símbolo (sem letra) não gera cardzinho", () => {
  assert.deepEqual(splitDealTitle("12/26 - Maria #1", "Maria"), { title: "12/26 - Maria #1", origin: null });
});
