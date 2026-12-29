import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFitPlan, buildPlan, effectiveSlots, autoDelayRange, buildAutoPlan, previewSend, suggestIntervalMinutes, SAFE_GAP_SEC, type PlanBase } from "../lib/campaigns/plan.ts";

// Segunda-feira 28/12/2026. Campo Grande = UTC-4.
const local = (h: number, m = 0, day = 28) => new Date(Date.UTC(2026, 11, day, h + 4, m));
const schedule = { allowedWeekdays: [1, 2, 3, 4, 5], windowStartHour: 7, windowEndHour: 18 };
const base = (over: Partial<PlanBase> = {}): PlanBase => ({
  now: local(7), count: 20, schedule, minSec: 25 * 60, maxSec: 35 * 60, dailyLimit: null, sentToday: 0, lastEventAt: null, ...over,
});
const gaps = (t: Date[]) => t.slice(1).map((d, i) => (d.getTime() - t[i].getTime()) / 1000);

test("sugestão: 20 contatos das 7h às 18h dá ~25 a 36 min e cabe no dia", () => {
  const s = suggestIntervalMinutes(20, schedule, local(7))!;
  assert.deepEqual([s.min, s.max, s.isToday], [24, 36, true]);
  const e = previewSend(base({ minSec: s.min * 60, maxSec: s.max * 60 }), false)!;
  assert.equal(e.days.length, 1);
});

test("sugestão: gente demais pra um dia não sugere abaixo do piso", () => {
  assert.equal(suggestIntervalMinutes(1000, schedule, local(7)), null);
});

test("plano novo respeita a faixa de intervalo e a janela", () => {
  const t = buildPlan(base({ count: 30 }));
  assert.equal(t.length, 30);
  assert.equal(t[0].getTime(), local(7).getTime());
  for (const d of t) assert.ok(d < local(18) || d >= local(7, 0, 29), d.toISOString());
  for (const g of gaps(t).filter((g) => g < 3600)) assert.ok(g >= 1500 && g <= 2100, String(g));
});

test("recalcular espalha quem falta até o fim da janela", () => {
  const { times, fitted } = buildFitPlan(base({ now: local(12), count: 10 }));
  assert.equal(fitted, 10);
  assert.ok(times[9] < local(18) && times[9] >= local(17, 45), times[9].toISOString());
  for (const g of gaps(times)) assert.ok(g >= SAFE_GAP_SEC, String(g));
});

test("recalcular: o que não cabe vai pro próximo dia", () => {
  const { times, fitted } = buildFitPlan(base({ now: local(17, 30), count: 40 }));
  assert.ok(fitted < 40 && fitted > 5);
  assert.equal(times.length, 40);
  assert.ok(times[fitted - 1] < local(18));
  assert.ok(times[fitted] >= local(7, 0, 29));
});

test("recalcular respeita o limite do dia já consumido", () => {
  const { times, fitted } = buildFitPlan(base({ now: local(12), count: 10, dailyLimit: 20, sentToday: 18 }));
  assert.equal(fitted, 2);
  assert.ok(times[2] >= local(7, 0, 29));
});

test("recalcular depois das 18h usa o dia seguinte", () => {
  const { times } = buildFitPlan(base({ now: local(20), count: 5 }));
  assert.ok(times[0] >= local(7, 0, 29) && times[0] < local(10, 0, 29), times[0].toISOString());
});

test("atrasados não saem em rajada; no horário, mantém o marcado", () => {
  const slots = effectiveSlots({ ...base({ now: local(12) }), planned: [local(9), local(10), local(15)], fallbackSec: 600 });
  assert.deepEqual(slots.map((s) => s.late), [true, true, false]);
  assert.equal(slots[0].at.getTime(), local(12).getTime());
  assert.equal(slots[1].at.getTime(), local(12, 25).getTime());
  assert.equal(slots[2].at.getTime(), local(15).getTime());
});

test("depois de um enviar agora, o próximo marcado só espera o piso", () => {
  const [next, after] = effectiveSlots({
    ...base({ now: local(14, 57), lastEventAt: local(14, 57) }),
    planned: [local(14, 58), local(15, 30)],
    fallbackSec: 600,
  });
  assert.equal(next.at.getTime(), local(14, 59).getTime());
  assert.equal(after.at.getTime(), local(15, 30).getTime());
});

test("sugestão com limite diário distribui o lote do dia (20 das 7h às 18h)", () => {
  const s = suggestIntervalMinutes(46, schedule, local(7), 20)!;
  assert.deepEqual([s.min, s.max, s.batch, s.isToday], [24, 36, 20, true]);
});

test("sugestão: resto de hoje curto demais passa pro próximo dia", () => {
  const s = suggestIntervalMinutes(46, schedule, local(17, 30), null)!;
  assert.equal(s.isToday, false);
  assert.equal(s.batch, 46);
});

test("sugestão aplicada: o lote do dia cabe mesmo no dia prometido, em qualquer cenário", () => {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  let checked = 0;
  for (const [start, end] of [[7, 18], [9, 18], [8, 12], [0, 23]]) {
    const w = { allowedWeekdays: [1, 2, 3, 4, 5], windowStartHour: start, windowEndHour: end };
    for (const hour of [6, 9, 11, 14, 17, 20]) {
      for (let count = 1; count <= 300; count += 1) {
        for (const limit of [null, 15, 20, 50]) {
          const now = local(hour, 7);
          const s = suggestIntervalMinutes(count, w, now, limit);
          if (!s) continue;
          const input = base({ now, count: s.batch, schedule: w, minSec: s.min * 60, maxSec: s.max * 60, dailyLimit: limit });
          // Começando no dia prometido (agora, ou na abertura do próximo).
          const from = s.isToday ? input : { ...input, now: local(start, 0, 29) };
          const times = buildPlan(from, random);
          const label = `${count} contatos, ${start}-${end}h, ${hour}h, limite ${limit}, ${s.min}-${s.max}min`;
          assert.equal(times.length, s.batch, label);
          assert.equal(new Set(times.map((d) => new Date(d.getTime() - 4 * 3600_000).toISOString().slice(0, 10))).size, 1, label);
          checked++;
        }
      }
    }
  }
  assert.ok(checked > 5000, String(checked));
});

test("recalcular em qualquer cenário: ordem crescente, na janela, sem ficar abaixo do piso", () => {
  let seed = 11;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (const hour of [6, 7, 12, 17, 18, 22]) {
    for (let count = 1; count <= 400; count += 3) {
      for (const limit of [null, 1, 15, 100]) {
        const { times, fitted } = buildFitPlan(base({ now: local(hour, 13), count, dailyLimit: limit }), random);
        const label = `${count}, ${hour}h, limite ${limit}`;
        assert.equal(times.length, count, label);
        assert.ok(fitted >= 1, label);
        for (const g of gaps(times)) assert.ok(g >= SAFE_GAP_SEC, label + " intervalo " + g);
        for (const d of times) {
          const h = new Date(d.getTime() - 4 * 3600_000).getUTCHours();
          assert.ok(h >= 7 && h < 18, label + " " + d.toISOString());
        }
        if (limit) {
          const perDay = new Map<string, number>();
          for (const d of times) perDay.set(d.toISOString().slice(0, 10), (perDay.get(d.toISOString().slice(0, 10)) ?? 0) + 1);
          for (const n of perDay.values()) assert.ok(n <= limit, label);
        }
      }
    }
  }
});

test("os dois exemplos da tela: 46 a 15/dia acaba quinta 9h; a 20/dia, quarta 9h15", () => {
  const w = { allowedWeekdays: [1, 2, 3, 4, 5], windowStartHour: 9, windowEndHour: 18 };
  const at = (limit: number) => previewSend(base({ now: local(16, 30), count: 46, schedule: w, minSec: 120, maxSec: 240, dailyLimit: limit }), false)!;
  assert.equal(at(15).finishAt.getTime(), local(9, 0, 31).getTime());
  assert.equal(at(20).finishAt.getTime(), local(9, 15, 30).getTime());
});

test("automático: cada dia leva o limite e vai até perto do fim da janela", () => {
  const w = { allowedWeekdays: [1, 2, 3, 4, 5], windowStartHour: 5, windowEndHour: 20 };
  const p = previewSend(base({ now: local(5), count: 31, schedule: w, dailyLimit: 10 }), true)!;
  assert.deepEqual(p.days.map((d) => d.count), [10, 10, 10, 1]);
  for (const d of p.days.slice(0, 3)) {
    assert.ok((d.last.getTime() - d.first.getTime()) / 3_600_000 > 13);
  }
});

test("automático em qualquer cenário: ninguém fica de fora, na janela, no limite e sem rajada", () => {
  let seed = 3;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (const [start, end] of [[7, 18], [9, 18], [5, 20], [8, 9]]) {
    const w = { allowedWeekdays: [1, 2, 3, 4, 5], windowStartHour: start, windowEndHour: end };
    for (const hour of [4, 9, 12, 17, 23]) {
      for (let count = 1; count <= 600; count += 7) {
        for (const limit of [null, 1, 10, 250]) {
          if (limit === 1 && count > 60) continue;
          const { times } = buildAutoPlan(base({ now: local(hour, 41), count, schedule: w, dailyLimit: limit }), random);
          const label = `${count}, ${start}-${end}h, ${hour}h, limite ${limit}`;
          assert.equal(times.length, count, label);
          for (const g of gaps(times)) assert.ok(g >= SAFE_GAP_SEC, label + " intervalo " + g);
          const perDay = new Map<string, number>();
          for (const d of times) {
            const l = new Date(d.getTime() - 4 * 3600_000);
            assert.ok(l.getUTCHours() >= start && l.getUTCHours() < end, label + " " + d.toISOString());
            assert.ok(l.getUTCDay() >= 1 && l.getUTCDay() <= 5, label);
            perDay.set(l.toISOString().slice(0, 10), (perDay.get(l.toISOString().slice(0, 10)) ?? 0) + 1);
          }
          if (limit) for (const n of perDay.values()) assert.ok(n <= limit, label);
        }
      }
    }
  }
});

test("faixa gravada no automático passa na validação (1 a 60 min)", () => {
  for (const count of [1, 2, 10, 100, 5000]) {
    for (const limit of [null, 1, 20, 1000]) {
      const r = autoDelayRange(count, schedule, limit);
      assert.ok(r.delayMinSec >= 120 && r.delayMinSec <= 600 && r.delayMaxSec >= r.delayMinSec && r.delayMaxSec <= 3600, JSON.stringify(r));
    }
  }
});

test("automático sorteia os intervalos e o começo de cada dia", () => {
  let seed = 7;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const { times } = buildAutoPlan(base({ now: local(5), count: 30, dailyLimit: 10 }), random);
  const gaps = times.slice(1, 10).map((t, i) => (t.getTime() - times[i].getTime()) / 60_000);
  assert.ok(Math.max(...gaps) > Math.min(...gaps) * 1.5, "intervalos variados");
  assert.ok(Math.min(...gaps) >= SAFE_GAP_SEC / 60);
  const firsts = [0, 10, 20].map((i) => times[i].getTime() % (24 * 60 * 60 * 1000));
  assert.equal(new Set(firsts).size, 3, "cada dia começa num horário diferente");
});
