/**
 * Horários MARCADOS dos envios de uma campanha (CampaignRecipient.plannedAt),
 * a sugestão de intervalo e a estimativa mostrada no formulário de disparo.
 * Módulo puro (roda no navegador e no servidor), testado em scripts/test-campaign-plan.ts.
 */
import { BRAZIL_UTC_OFFSET_HOURS, brazilDateKey, brazilStartOfDay, getBrazilParts } from "@/lib/timezone";
import { nextAllowedSendWindow, type CampaignWindowConfig } from "@/lib/campaigns/estimate";
import { estimateQueueSlots } from "@/lib/campaigns/queue-estimate";

/** Limite diário que já vem preenchido; nenhuma campanha nova sai sem limite. */
export const DEFAULT_DAILY_CAP = 10;
/** Piso entre dois envios, por segurança do número. */
export const SAFE_GAP_SEC = 120;
/** Passou disso do horário marcado, o envio conta como atrasado. */
export const LATE_AFTER_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type PlanBase = {
  now: Date;
  count: number;
  schedule: CampaignWindowConfig;
  minSec: number;
  maxSec: number;
  dailyLimit: number | null;
  sentToday: number;
  lastEventAt: Date | null;
};

function hasSchedule(s: CampaignWindowConfig): boolean {
  return s.allowedWeekdays.length > 0 && s.windowEndHour > s.windowStartHour;
}

function windowEndOf(ms: number, endHour: number): number {
  const p = getBrazilParts(new Date(ms));
  return Date.UTC(p.year, p.month, p.day, endHour + BRAZIL_UTC_OFFSET_HOURS, 0, 0);
}

/** Intervalo irregular dentro da faixa (mesma distribuição do motor). */
function sampleGap(minSec: number, maxSec: number, random: () => number): number {
  if (maxSec <= minSec) return minSec;
  const u = Math.max(random(), 1e-9);
  const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
  return Math.min(maxSec, Math.max(minSec, (minSec + maxSec) / 2 + z * ((maxSec - minSec) / 4)));
}

/** Horários de uma campanha nova: a faixa de intervalo escolhida, dentro da janela. */
export function buildPlan(input: PlanBase, random: () => number = Math.random): Date[] {
  const nextStepSec = () => sampleGap(input.minSec, input.maxSec, random);
  return estimateQueueSlots({ ...input, intervalSec: (input.minSec + input.maxSec) / 2, nextStepSec });
}

/**
 * Espalha até `count` envios no próximo dia com janela aberta (hoje: só o que
 * resta), respeitando o limite diário e nunca abaixo de SAFE_GAP_SEC.
 * `end` é o fim dessa janela; null = não há como enviar.
 */
function fitDay(input: PlanBase, random: () => number): { times: Date[]; end: number } | null {
  const { schedule, count, dailyLimit } = input;
  if (count <= 0 || !hasSchedule(schedule) || (dailyLimit !== null && dailyLimit <= 0)) return null;

  const earliest = Math.max(input.now.getTime(), input.lastEventAt ? input.lastEventAt.getTime() + SAFE_GAP_SEC * 1000 : 0);
  let start = nextAllowedSendWindow(schedule, new Date(earliest)).getTime();
  const isToday = brazilDateKey(new Date(start)) === brazilDateKey(input.now);
  let capLeft = dailyLimit === null ? Infinity : dailyLimit - (isToday ? input.sentToday : 0);
  if (capLeft <= 0) {
    start = nextAllowedSendWindow(schedule, new Date(brazilStartOfDay(new Date(start)).getTime() + DAY_MS)).getTime();
    capLeft = dailyLimit ?? Infinity;
  }

  const end = windowEndOf(start, schedule.windowEndHour);
  const span = end - start;
  const margin = Math.min(5 * 60 * 1000, span * 0.05);
  const fitted = Math.min(count, capLeft, Math.floor((span - margin) / (SAFE_GAP_SEC * 1000)) + 1);
  // Horários sorteados, pra não parecer robô: cada intervalo tem um peso aleatório
  // (de 0,3 a 1,7 vez a média), sobre o piso de segurança que todos respeitam.
  // Dia que ainda vai abrir também não começa cravado na hora de abertura.
  const floor = SAFE_GAP_SEC * 1000;
  const weights = [start > earliest ? random() * 0.8 : 0];
  for (let i = 1; i < fitted; i++) weights.push(0.3 + random() * 1.4);
  const total = weights.reduce((sum, w) => sum + w, random() * 0.5);
  const free = Math.max(0, span - margin - Math.max(0, fitted - 1) * floor);
  const times: Date[] = [];
  let used = 0;
  for (let i = 0; i < fitted; i++) {
    used += weights[i];
    times.push(new Date(Math.round(start + i * floor + (total > 0 ? (free * used) / total : 0))));
  }
  return { times, end };
}

/**
 * "Recalcular horários": espalha quem falta de agora até o fim da janela; o que
 * não couber vai pros próximos dias no intervalo normal da campanha.
 */
export function buildFitPlan(input: PlanBase, random: () => number = Math.random): { times: Date[]; fitted: number } {
  const day = fitDay(input, random);
  if (!day) return { times: [], fitted: 0 };
  const times = day.times;
  const fitted = times.length;
  if (input.count > fitted) {
    times.push(...buildPlan({ ...input, now: new Date(day.end), count: input.count - fitted, sentToday: 0, lastEventAt: null }, random));
  }
  return { times, fitted };
}

/** Intervalo automático: TODO dia é distribuído dentro da janela. `fitted` = quantos no 1º dia. */
export function buildAutoPlan(input: PlanBase, random: () => number = Math.random): { times: Date[]; fitted: number } {
  const times: Date[] = [];
  let fitted = 0;
  let next = input;
  while (times.length < input.count) {
    const day = fitDay({ ...next, count: input.count - times.length }, random);
    if (!day || day.times.length === 0) break;
    if (times.length === 0) fitted = day.times.length;
    times.push(...day.times);
    next = { ...input, now: new Date(day.end), sentToday: 0, lastEventAt: null };
  }
  return { times, fitted };
}

/**
 * Faixa gravada numa campanha automática. Os envios seguem os horários marcados;
 * a faixa só vale pra recuperar atraso e pro reenvio/remarketing.
 */
export function autoDelayRange(count: number, schedule: CampaignWindowConfig, dailyLimit: number | null): { delayMinSec: number; delayMaxSec: number } {
  const batch = Math.max(1, Math.min(count, dailyLimit ?? count));
  const windowMinutes = Math.max(1, schedule.windowEndHour - schedule.windowStartHour) * 60;
  const gap = windowMinutes / batch;
  const min = Math.min(10, Math.max(2, Math.floor(gap * 0.5)));
  const max = Math.min(60, Math.max(min, Math.floor(gap * 1.1)));
  return { delayMinSec: min * 60, delayMaxSec: max * 60 };
}

export type SendDay = { key: string; count: number; first: Date; last: Date };

/** O que o formulário mostra: quando sai cada um, dia a dia. */
export function previewSend(input: PlanBase, auto: boolean): { days: SendDay[]; startAt: Date; finishAt: Date; averageMinutes: number | null } | null {
  const meanSec = (input.minSec + input.maxSec) / 2;
  if (input.count <= 0 || !hasSchedule(input.schedule) || (!auto && meanSec <= 0)) return null;
  // random fixo em 0,5 = sem irregularidade, pra prévia não "pular" a cada tecla.
  const times = auto ? buildAutoPlan(input, () => 0.5).times : estimateQueueSlots({ ...input, intervalSec: meanSec });
  if (times.length < input.count) return null;

  const days: SendDay[] = [];
  let gapSum = 0;
  let gapCount = 0;
  for (const at of times) {
    const key = brazilDateKey(at);
    const day = days[days.length - 1];
    if (day && day.key === key) {
      gapSum += at.getTime() - day.last.getTime();
      gapCount++;
      day.count++;
      day.last = at;
    } else days.push({ key, count: 1, first: at, last: at });
  }
  return { days, startAt: times[0], finishAt: times[times.length - 1], averageMinutes: gapCount ? Math.max(1, Math.round(gapSum / gapCount / 60_000)) : null };
}

/**
 * Quando cada um da fila deve sair de fato, dado o horário marcado: o atrasado
 * não sai em rajada, e fora da janela/teto do dia empurra pro próximo dia.
 */
export function effectiveSlots(input: PlanBase & { planned: (Date | null)[]; fallbackSec: number }): { at: Date; late: boolean }[] {
  const { now, schedule, planned, dailyLimit, minSec } = input;
  if (!hasSchedule(schedule) || (dailyLimit !== null && dailyLimit <= 0)) return [];
  const out: { at: Date; late: boolean }[] = [];
  let previous = input.lastEventAt?.getTime() ?? null;
  let day = brazilDateKey(now);
  let used = input.sentToday;

  for (const mark of planned) {
    const late = !!mark && now.getTime() - mark.getTime() > LATE_AFTER_MS;
    const gapSec = !mark ? input.fallbackSec : late ? minSec : Math.min(minSec, SAFE_GAP_SEC);
    const floor = previous === null ? now.getTime() : previous + gapSec * 1000;
    let at = Math.max(now.getTime(), floor, mark?.getTime() ?? 0);
    at = nextAllowedSendWindow(schedule, new Date(at)).getTime();
    let key = brazilDateKey(new Date(at));
    if (key !== day) used = 0;
    if (dailyLimit !== null && used >= dailyLimit) {
      at = nextAllowedSendWindow(schedule, new Date(brazilStartOfDay(new Date(at)).getTime() + DAY_MS)).getTime();
      key = brazilDateKey(new Date(at));
      used = 0;
    }
    day = key;
    used += 1;
    previous = at;
    out.push({ at: new Date(at), late });
  }
  return out;
}

/**
 * Intervalo (em minutos) pra distribuir o lote de UM dia (todos, ou o limite
 * diário) até o fim da janela. Usa o que resta de hoje; se não couber mais,
 * a janela inteira do próximo dia. null = nem num dia inteiro cabe.
 */
export function suggestIntervalMinutes(
  count: number,
  schedule: CampaignWindowConfig,
  now: Date,
  dailyLimit: number | null = null,
): { min: number; max: number; batch: number; isToday: boolean } | null {
  const batch = Math.min(count, dailyLimit ?? count);
  if (batch <= 0 || !hasSchedule(schedule)) return null;
  const gapFrom = (start: number) => (windowEndOf(start, schedule.windowEndHour) - start) / 60_000 / batch;
  const fits = (gap: number) => gap >= SAFE_GAP_SEC / 60 + 0.5;

  let start = nextAllowedSendWindow(schedule, now).getTime();
  if (!fits(gapFrom(start))) {
    const tomorrow = new Date(brazilStartOfDay(new Date(start)).getTime() + DAY_MS);
    start = nextAllowedSendWindow(schedule, tomorrow).getTime();
    if (!fits(gapFrom(start))) return null;
  }
  const gap = gapFrom(start);
  const min = Math.min(50, Math.max(SAFE_GAP_SEC / 60, Math.floor(gap * 0.75)));
  const max = Math.min(60, Math.max(min, Math.floor(gap * 1.1)));
  return { min, max, batch, isToday: brazilDateKey(new Date(start)) === brazilDateKey(now) };
}
