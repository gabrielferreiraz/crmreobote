/**
 * Tela "Negócios ganhos" — período, somas e ranking (funções puras):
 *
 *   node --experimental-strip-types --test scripts/test-wins-view.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addMonths,
  chartMonths,
  dayInPeriod,
  monthTouchesPeriod,
  periodLabel,
  monthLabel,
  normalizePeriod,
  rankPeople,
  searchable,
  sumBuckets,
  type WinsBucket,
} from "../lib/reports/wins-view.ts";

const bucket = (day: string, pipelineId: string, count: number, value: number, split = 0): WinsBucket => ({
  day,
  pipelineId,
  count,
  value,
  gross: value * 2,
  splitCount: split ? 1 : 0,
  splitValue: split,
});
const buckets = [bucket("2026-11-10", "a", 2, 100), bucket("2026-11-10", "b", 1, 50, 50), bucket("2025-03-31", "a", 1, 30)];

test("período: histórico, ano, mês e valor inválido na URL", () => {
  assert.equal(normalizePeriod("2026-11"), "2026-11");
  assert.equal(normalizePeriod("2026"), "2026");
  for (const bad of [null, "", "2026-13", "abc", "2026-1"]) assert.equal(normalizePeriod(bad), "all");
  assert.equal(dayInPeriod("2026-11-30", "2026"), true);
  assert.equal(dayInPeriod("2025-11-30", "2026"), false);
  assert.equal(dayInPeriod("", "all"), true);
  assert.equal(dayInPeriod("", "2026"), false);
});

test("datas escolhidas: as duas pontas contam; intervalo inválido vira histórico", () => {
  const period = "2026-11-05_2026-11-10";
  assert.equal(normalizePeriod(period), period);
  for (const bad of ["2026-11-10_2026-11-05", "2026-02-31_2026-03-05", "2026-11-05_", "2026-11-05"]) assert.equal(normalizePeriod(bad), "all");
  assert.deepEqual(["2026-11-04", "2026-11-05", "2026-11-10", "2026-11-11", ""].map((d) => dayInPeriod(d, period)), [false, true, true, false, false]);
  assert.equal(sumBuckets(buckets, period, "").count, 3);
  assert.equal(sumBuckets(buckets, "2026-11-11_2026-11-30", "").count, 0);
  assert.equal(monthTouchesPeriod("2026-11", "2026-10-20_2026-12-01"), true);
  assert.equal(monthTouchesPeriod("2026-09", "2026-10-20_2026-12-01"), false);
  assert.equal(periodLabel(period, "2026-12"), "05/11/2026 a 10/11/2026");
  assert.equal(periodLabel("2026-11-05_2026-11-05", "2026-12"), "05/11/2026");
  assert.equal(chartMonths("2024-01-01_2024-02-01", "2026-12")[0], "2024-01");
});

test("soma por período e funil", () => {
  assert.deepEqual(sumBuckets(buckets, "all", ""), { count: 4, value: 180, gross: 360, splitCount: 1, splitValue: 50 });
  assert.equal(sumBuckets(buckets, "2026-11", "").count, 3);
  assert.equal(sumBuckets(buckets, "2026-11", "a").value, 100);
  assert.equal(sumBuckets(buckets, "2024", "").count, 0);
});

test("ranking muda com o período", () => {
  const person = (id: string, list: WinsBucket[]) => ({ id, name: id, photoUrl: null, active: true, team: null, buckets: list });
  const people = [person("A", [bucket("2026-11-10", "a", 1, 10), bucket("2026-10-02", "a", 1, 500)]), person("B", [bucket("2026-11-10", "a", 1, 90)])];
  assert.deepEqual(rankPeople(people, "2026-11", "").map((r) => r.person.id), ["B", "A"]);
  assert.deepEqual(rankPeople(people, "all", "").map((r) => r.person.id), ["A", "B"]);
});

test("meses do gráfico: últimos 12 ou o ano escolhido", () => {
  assert.equal(addMonths("2026-01", -1), "2025-12");
  const last = chartMonths("all", "2026-12");
  assert.deepEqual([last.length, last[0], last[11]], [12, "2026-01", "2026-12"]);
  assert.equal(chartMonths("2024-05", "2026-12")[0], "2024-01");
  assert.equal(chartMonths("2023", "2026-12")[11], "2023-12");
  assert.equal(monthLabel("2026-11", "2026-12"), "Novembro");
  assert.equal(monthLabel("2025-11", "2026-12"), "Novembro de 2025");
});

test("busca ignora acento e maiúscula", () => {
  assert.equal(searchable("Fátima JOSÉ"), "fatima jose");
});
