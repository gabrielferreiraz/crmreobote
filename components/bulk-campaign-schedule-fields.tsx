"use client";

import { useEffect, useState } from "react";
import { DualRangeSlider } from "@/components/dual-range-slider";
import { autoDelayRange, previewSend, suggestIntervalMinutes } from "@/lib/campaigns/plan";

const MIN_INTERVAL_MINUTES = 1;
const MAX_INTERVAL_MINUTES = 60;
const WEEKDAYS = [
  { value: 0, label: "Dom" },
  { value: 1, label: "Seg" },
  { value: 2, label: "Ter" },
  { value: 3, label: "Qua" },
  { value: 4, label: "Qui" },
  { value: 5, label: "Sex" },
  { value: 6, label: "Sab" },
] as const;

export type BulkCampaignSchedule = {
  delayMinSec: number;
  delayMaxSec: number;
  dailyCap: string;
  allowedWeekdays: number[];
  windowStartHour: string;
  windowEndHour: string;
  /** O sistema calcula o intervalo pelo horário e pelo limite. */
  autoInterval: boolean;
};

function parseSchedule(value: BulkCampaignSchedule) {
  const start = Number(value.windowStartHour);
  const end = Number(value.windowEndHour);
  const problem =
    value.windowStartHour === "" || value.windowEndHour === "" || !(end > start)
      ? "O horário final precisa ser depois do inicial."
      : value.allowedWeekdays.length === 0
        ? "Escolha ao menos um dia da semana."
        : !(Number.isInteger(Number(value.dailyCap)) && Number(value.dailyCap) >= 1 && Number(value.dailyCap) <= 10_000)
          ? "Informe o máximo de contatos por dia."
          : !value.autoInterval && value.delayMaxSec < value.delayMinSec
          ? "O intervalo máximo precisa ser maior que o mínimo."
          : null;
  return {
    problem,
    schedule: { allowedWeekdays: value.allowedWeekdays, windowStartHour: start, windowEndHour: end },
    dailyLimit: Number(value.dailyCap) > 0 ? Number(value.dailyCap) : null,
  };
}

/** Os três campos de ritmo que vão pro servidor. */
export function sendTiming(value: BulkCampaignSchedule, count: number) {
  if (!value.autoInterval) return { delayMinSec: value.delayMinSec, delayMaxSec: value.delayMaxSec, autoInterval: false };
  const { schedule, dailyLimit } = parseSchedule(value);
  return { ...autoDelayRange(count, schedule, dailyLimit), autoInterval: true };
}

/** Falta algo pra poder enviar? */
export function scheduleProblem(value: BulkCampaignSchedule): string | null {
  return parseSchedule(value).problem;
}

function roundedMinutes(seconds: number): number {
  return Math.min(MAX_INTERVAL_MINUTES, Math.max(MIN_INTERVAL_MINUTES, Math.round(seconds / 60)));
}

const TZ = "America/Campo_Grande";
const fmtTime = new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const fmtDay = new Intl.DateTimeFormat("pt-BR", { timeZone: TZ, weekday: "short", day: "2-digit", month: "2-digit" });
const fmtKey = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });

function dayName(at: Date, now: Date): string {
  if (fmtKey.format(at) === fmtKey.format(now)) return "Hoje";
  if (fmtKey.format(at) === fmtKey.format(new Date(now.getTime() + 86_400_000))) return "Amanhã";
  return fmtDay.format(at).replace(".", "");
}

/** Relógio que anda: a previsão depende da hora e o formulário pode ficar aberto. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** "O que vai acontecer": fica ao lado do formulário (ou dentro dele em tela estreita). */
export function SendForecastCard({ value, count }: { value: BulkCampaignSchedule; count: number }) {
  const now = useNow();
  const { problem, schedule, dailyLimit } = parseSchedule(value);
  const timing = sendTiming(value, count);
  const preview =
    !problem && count > 0
      ? previewSend(
          { now, count, schedule, minSec: timing.delayMinSec, maxSec: timing.delayMaxSec, dailyLimit, sentToday: 0, lastEventAt: null },
          value.autoInterval,
        )
      : null;

  const title = (
    <div className="flex items-center justify-between gap-2">
      <h3 className="text-[17px] font-semibold text-neutral-900 dark:text-white">Previsão de envio</h3>
      <span className="rounded-full bg-neutral-100 px-2.5 py-0.5 text-[11px] font-medium text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">estimativa</span>
    </div>
  );

  if (!preview) {
    return (
      <div className="space-y-3">
        {title}
        <p className="text-[15px] text-neutral-700 dark:text-neutral-200">{count <= 0 ? "Escolha quem vai receber." : (problem ?? "Ajuste o horário e o limite.")}</p>
      </div>
    );
  }

  const { days, startAt, finishAt, averageMinutes } = preview;
  const perDay = Math.max(...days.map((d) => d.count));
  const fast = averageMinutes !== null && averageMinutes < 3;
  const shortFirstDay = days.length > 1 && days[0].count < perDay && fmtKey.format(days[0].first) === fmtKey.format(now);
  const facts = [
    ["Começa", `${dayName(startAt, now)}, ${fmtTime.format(startAt)}`],
    ["Por dia", `${days.length > 1 ? "até " : ""}${perDay} contato${perDay === 1 ? "" : "s"}`],
    ...(shortFirstDay ? [["Hoje", `só ${days[0].count} até as ${schedule.windowEndHour}h`]] : []),
    ...(averageMinutes === null ? [] : [["Intervalo médio", `${averageMinutes} min`]]),
  ];

  return (
    <div className="space-y-5" aria-live="polite">
      {title}

      <div>
        <p className="flex items-baseline gap-2 text-neutral-900 dark:text-white">
          <span className="text-[47px] font-bold tabular-nums">{days.length}</span>
          <span className="text-[19px] font-semibold">dia{days.length === 1 ? "" : "s"} de envio</span>
        </p>
        <p className="mt-1 text-[15px] text-neutral-600 dark:text-neutral-300">
          {count} contato{count === 1 ? "" : "s"}
        </p>
      </div>

      <div>
        <p className="text-[17px] font-semibold text-neutral-800 dark:text-neutral-100">Termina</p>
        <p className="text-[23px] font-bold tabular-nums text-brand">{`${dayName(finishAt, now)}, ${fmtTime.format(finishAt)}`}</p>
      </div>

      <dl className="divide-y divide-neutral-200 border-y border-neutral-200 text-[17px] dark:divide-neutral-800 dark:border-neutral-800">
        {facts.map(([label, text]) => (
          <div key={label} className="flex items-baseline justify-between gap-3 py-2.5">
            <dt className="font-semibold text-neutral-800 dark:text-neutral-100">{label}</dt>
            <dd className="text-right tabular-nums text-neutral-700 dark:text-neutral-200">{text}</dd>
          </div>
        ))}
      </dl>

      {fast && <p className="text-[13px] font-semibold text-amber-700 dark:text-amber-400">Ritmo alto: risco de bloqueio.</p>}
      <p className="text-[13px] text-neutral-600 dark:text-neutral-300">Horários sorteados. Deixe o WhatsApp conectado.</p>
    </div>
  );
}

/** Intervalo: automático por padrão; manual pra quem quiser escolher. */
function IntervalField({ value, count, update }: { value: BulkCampaignSchedule; count: number; update: (patch: Partial<BulkCampaignSchedule>) => void }) {
  const now = useNow();
  if (value.autoInterval) {
    return (
      <div className="space-y-1.5">
        <span className="field-label">Intervalo entre envios</span>
        <p className="flex items-center gap-4 text-base">
          <strong className="text-neutral-900 dark:text-white">Automático</strong>
          <button type="button" onClick={() => update({ autoInterval: false })} className="font-medium text-brand hover:underline">
            Definir manualmente
          </button>
        </p>
      </div>
    );
  }

  const { problem, schedule, dailyLimit } = parseSchedule(value);
  const suggestion = !problem && count > 0 ? suggestIntervalMinutes(count, schedule, now, dailyLimit) : null;
  const differs = !!suggestion && (suggestion.min * 60 !== value.delayMinSec || suggestion.max * 60 !== value.delayMaxSec);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="field-label">Intervalo entre envios</label>
        <button type="button" onClick={() => update({ autoInterval: true })} className="btn-ghost btn-sm">
          Voltar ao automático
        </button>
      </div>
      <DualRangeSlider
        min={MIN_INTERVAL_MINUTES}
        max={MAX_INTERVAL_MINUTES}
        value={[roundedMinutes(value.delayMinSec), roundedMinutes(value.delayMaxSec)]}
        onChange={([delayMinMinutes, delayMaxMinutes]) => update({ delayMinSec: delayMinMinutes * 60, delayMaxSec: delayMaxMinutes * 60 })}
      />
      <div className="flex flex-wrap items-center gap-2 text-sm text-neutral-600 dark:text-neutral-400">
        <span>De</span>
        {(["delayMinSec", "delayMaxSec"] as const).map((key, i) => (
          <span key={key} className="contents">
            {i === 1 && <span>a</span>}
            <input
              type="number"
              min={MIN_INTERVAL_MINUTES}
              max={MAX_INTERVAL_MINUTES}
              value={roundedMinutes(value[key])}
              onInput={(event) => {
                event.currentTarget.value = event.currentTarget.value.replace(/^0+(?=\d)/, "");
              }}
              onChange={(event) => update({ [key]: Number(event.target.value) * 60 })}
              className="field-input w-20 px-2 py-1 text-center"
              aria-label={i === 0 ? "Intervalo mínimo em minutos" : "Intervalo máximo em minutos"}
            />
          </span>
        ))}
        <span>minutos</span>
      </div>
      {suggestion && differs && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-neutral-600 dark:text-neutral-400">
          <span>
            Sugestão: de {suggestion.min} a {suggestion.max} minutos.
          </span>
          <button type="button" onClick={() => update({ delayMinSec: suggestion.min * 60, delayMaxSec: suggestion.max * 60 })} className="btn-secondary btn-sm">
            Usar
          </button>
        </div>
      )}
    </div>
  );
}

/** Configuração de agenda/ritmo compartilhada pelos envios em massa de Clientes e Pipeline. */
export function BulkCampaignScheduleFields({
  value,
  onChange,
  contactCount = 0,
}: {
  value: BulkCampaignSchedule;
  onChange: (value: BulkCampaignSchedule) => void;
  /** Quantos vão receber; 0 esconde a estimativa. */
  contactCount?: number;
}) {
  function update(patch: Partial<BulkCampaignSchedule>) {
    onChange({ ...value, ...patch });
  }

  function toggleWeekday(day: number) {
    update({
      allowedWeekdays: value.allowedWeekdays.includes(day)
        ? value.allowedWeekdays.filter((current) => current !== day)
        : [...value.allowedWeekdays, day].sort((a, b) => a - b),
    });
  }

  return (
    <section className="space-y-4 border-t border-neutral-100 pt-5 dark:border-neutral-800">
      <h3 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">Ritmo de envio</h3>

      <div className="space-y-2">
        <label className="field-label">Horário de envio</label>
        <div className="flex items-center gap-2 text-sm text-neutral-600 dark:text-neutral-400">
          <span>Das</span>
          <input
            type="number"
            min={0}
            max={23}
            value={value.windowStartHour}
            onInput={(event) => {
              event.currentTarget.value = event.currentTarget.value.replace(/^0+(?=\d)/, "");
            }}
            onChange={(event) => update({ windowStartHour: event.target.value })}
            className="field-input w-20 px-2 py-1 text-center"
          />
          <span>às</span>
          <input
            type="number"
            min={0}
            max={23}
            value={value.windowEndHour}
            onInput={(event) => {
              event.currentTarget.value = event.currentTarget.value.replace(/^0+(?=\d)/, "");
            }}
            onChange={(event) => update({ windowEndHour: event.target.value })}
            className="field-input w-20 px-2 py-1 text-center"
          />
          <span>h</span>
        </div>
      </div>

      <div className="space-y-2">
        <span className="field-label">Quais dias enviar?</span>
        <div className="flex flex-wrap gap-1.5">
          {WEEKDAYS.map((day) => {
            const selected = value.allowedWeekdays.includes(day.value);
            return (
              <button
                key={day.value}
                type="button"
                onClick={() => toggleWeekday(day.value)}
                aria-pressed={selected}
                className={`min-w-12 rounded-md border px-2.5 py-1.5 text-sm font-medium transition-colors ${
                  selected
                    ? "border-brand bg-brand text-white"
                    : "border-neutral-300 text-neutral-600 hover:border-neutral-400 dark:border-neutral-700 dark:text-neutral-300 dark:hover:border-neutral-600"
                }`}
              >
                {day.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2">
        <label className="field-label" htmlFor="bulk-daily-cap">Máximo de contatos por dia</label>
        <input
          id="bulk-daily-cap"
          type="number"
          min={1}
          max={10000}
          value={value.dailyCap}
          required
          onInput={(event) => {
            event.currentTarget.value = event.currentTarget.value.replace(/^0+(?=\d)/, "");
          }}
          onChange={(event) => update({ dailyCap: event.target.value })}
          className="field-input w-44 px-3 py-1.5"
        />
      </div>

      <IntervalField value={value} count={contactCount} update={update} />

      {/* Tela estreita: a previsão vai aqui; na larga, no cartão ao lado do modal. */}
      <div className="border-t border-neutral-100 pt-4 dark:border-neutral-800 lg:hidden">
        <SendForecastCard value={value} count={contactCount} />
      </div>
    </section>
  );
}
