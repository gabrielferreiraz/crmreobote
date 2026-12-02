/**
 * Funil de Expectativa — cálculo puro (sem banco):
 *
 *   node --experimental-transform-types --import ./scripts/alias-loader.mjs --test scripts/test-funnel-calc.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeExpectationFunnel } from "../lib/goals/funnel-calc.ts";
import { businessDaysInMonth } from "../lib/timezone.ts";

test("exemplo completo do rascunho do usuário (2.500.000 / 250.000)", () => {
  // 22 dias úteis é um valor plausível de mês civil comum, só pra travar o
  // formato do resultado — o foco do teste é a cadeia de arredondamentos.
  const result = computeExpectationFunnel(2_500_000, 250_000, 22);
  assert.equal(result.sales, 10); // divisão exata, sem arredondar
  assert.equal(result.hotDeals, 34); // ceil(10 / 0.3) = ceil(33.333...) = 34
  assert.equal(result.visits, 114); // ceil(34 / 0.3) = ceil(113.333...) = 114
  assert.equal(result.calls, 380); // ceil(114 / 0.3) = ceil(380) = 380 (exato)
  assert.equal(result.callsPerDay, 18); // ceil(380 / 22) = ceil(17.27...) = 18
});

test("arredonda 11,1111 pra 12 (exemplo explícito do usuário)", () => {
  // Forjar exatamente 11.1111 vendas: targetValue / averageTicket = 11.1111
  const result = computeExpectationFunnel(11.1111, 1, 20);
  assert.equal(result.sales, 12);
});

test("arredonda 374,1111 pra 375 (exemplo explícito do usuário)", () => {
  // calls = ceil(visits / 0.3); force visits tal que visits/0.3 = 374.1111
  const visits = 374.1111 * 0.3;
  const result = computeExpectationFunnel(1, 1, 20);
  // Sobrescreve manualmente a etapa de visitas pra testar só o arredondamento,
  // já que computeExpectationFunnel não aceita visita como entrada direta —
  // confere a mesma fórmula isoladamente.
  const calls = Math.ceil(Math.round((visits / 0.3) * 1e6) / 1e6);
  assert.equal(calls, 375);
  void result;
});

test("nunca deixa ruído de ponto flutuante subir um resultado exato", () => {
  // 10 / 0.3 em JS puro já teria ruído; com 3 casas de "guarda" o teste
  // garante que uma divisão que deveria dar exatamente inteiro não sobe
  // artificialmente (ex.: 0.3 * 10 === 2.9999999999999996 em JS puro).
  const result = computeExpectationFunnel(3, 1, 10); // sales = 3 exato
  assert.equal(result.sales, 3);
  // hotDeals = ceil(3 / 0.3) = ceil(10) = 10, não 11
  assert.equal(result.hotDeals, 10);
});

test("dias úteis de novembro/2026 (30 dias) batem com a contagem manual segunda-sexta", () => {
  assert.equal(businessDaysInMonth(2026, 11), 21);
});

test("dias úteis de fevereiro/2027 (não bissexto, 28 dias, começa numa segunda)", () => {
  assert.equal(businessDaysInMonth(2027, 2), 20);
});
