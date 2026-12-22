"use client";

/**
 * "Agendar" — o próximo passo do negócio (ver lib/deals/next-step.ts).
 * Uma linha de botões com o tipo; escolhido um, abre um quadro com Quando
 * (atalhos de dia + data + hora; o título é automático) e, quando cabe, quem vai junto ou a
 * mensagem automática do WhatsApp. Usado no formulário de atividade do
 * negócio (computador e celular) e na janela "E agora?" depois de concluir
 * tarefa.
 */

import { useMemo, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import { Phone, MapPin, Users2 } from "lucide-react";
import { WhatsAppIcon } from "@/components/icons/whatsapp-icon";
import { DatePicker } from "@/components/date-picker";
import { TimePicker } from "@/components/time-picker";
import { TaskCompanionSelect } from "@/components/task-companion-select";
import { ScheduleWhatsAppToggle } from "@/components/schedule-whatsapp-toggle";
import {
  NEXT_STEP_STORAGE_KEY,
  nextStepAllowsCompanion,
  nextStepNeedsTime,
  orderedNextStepTypes,
  quickNextStepDates,
  withNextStepType,
  type NextStep,
  type NextStepType,
} from "@/lib/deals/next-step";

// Os mesmos ícones das abas do registro (ver ACTIVITY_TABS em lib/activity-icons.tsx).
const TYPE_ICON: Record<NextStepType, ComponentType<{ className?: string; strokeWidth?: number }>> = {
  CALL: Phone,
  WHATSAPP: WhatsAppIcon,
  VISIT: MapPin,
  VIDEO_CALL: Users2,
};

export function readLastNextStepType(): string | null {
  try {
    return window.localStorage.getItem(NEXT_STEP_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function rememberNextStepType(type: NextStepType) {
  try {
    window.localStorage.setItem(NEXT_STEP_STORAGE_KEY, type);
  } catch {
    // navegador sem armazenamento (modo privado): só não lembra
  }
}

function subscribeNothing() {
  return () => {};
}

const chip =
  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors";
const chipIdle =
  "border-neutral-200 bg-white text-neutral-600 hover:border-neutral-300 hover:text-neutral-900 dark:border-neutral-700 dark:bg-transparent dark:text-neutral-300 dark:hover:border-neutral-500 dark:hover:text-white";
const chipOn = "border-brand bg-brand text-white";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5 sm:grid-cols-[4.5rem_minmax(0,1fr)] sm:items-center sm:gap-3">
      <span className="text-xs font-medium text-neutral-500 dark:text-neutral-400">{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function NextStepPicker({
  value,
  onChange,
  contactName,
  ownerId,
  title = "Agendar",
  showNone = true,
}: {
  value: NextStep;
  onChange: (next: NextStep) => void;
  contactName: string;
  /** Responsável do negócio — a lista de "levar alguém junto" vem da equipe dele. */
  ownerId: string;
  title?: string;
  /** No formulário dá para desistir ("Não agendar"); na janela pós-conclusão quem pula é "Agora não". */
  showNone?: boolean;
}) {
  // Lido do navegador sem setState em efeito; no servidor é sempre null (ordem padrão).
  const lastUsed = useSyncExternalStore(subscribeNothing, readLastNextStepType, () => null);
  const types = useMemo(() => orderedNextStepTypes(lastUsed), [lastUsed]);
  // Recalculado a cada render: a tela pode ficar aberta de um dia para o outro.
  const quickDates = quickNextStepDates();
  const needsTime = nextStepNeedsTime(value.type);

  function pickType(type: NextStepType | null) {
    onChange(withNextStepType(value, type, contactName));
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{title}</span>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Próximo passo">
          {types.map((t) => {
            const Icon = TYPE_ICON[t.type];
            const active = value.type === t.type;
            return (
              <button
                key={t.type}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => pickType(active && showNone ? null : t.type)}
                className={`${chip} ${active ? chipOn : chipIdle}`}
              >
                <Icon className="h-3.5 w-3.5" strokeWidth={2} />
                {t.label}
              </button>
            );
          })}
          {showNone && value.type && (
            <button
              type="button"
              onClick={() => pickType(null)}
              className="h-8 px-2 text-xs font-medium text-neutral-500 underline-offset-2 hover:text-neutral-800 hover:underline dark:text-neutral-400 dark:hover:text-neutral-200"
            >
              Não agendar
            </button>
          )}
        </div>
      </div>

      {value.type && (
        <div className="space-y-3 rounded-lg bg-neutral-50 p-3 dark:bg-white/[0.03]">
          <Row label="Quando">
            <div className="flex flex-wrap items-center gap-1.5">
              {quickDates.map((d) => (
                <button
                  key={d.date}
                  type="button"
                  onClick={() => onChange({ ...value, date: d.date })}
                  aria-pressed={value.date === d.date}
                  className={`${chip} ${value.date === d.date ? chipOn : chipIdle}`}
                >
                  {d.label}
                </button>
              ))}
              <div className="w-36">
                <DatePicker
                  value={value.date}
                  onChange={(date) => onChange({ ...value, date })}
                  placeholder="Outro dia"
                  className="h-8 w-full px-2 text-xs"
                />
              </div>
              <span className="px-0.5 text-xs text-neutral-500 dark:text-neutral-400">às</span>
              <div className="w-28">
                <TimePicker
                  value={value.time}
                  onChange={(time) => onChange({ ...value, time })}
                  placeholder={needsTime ? "--:--" : "Sem hora"}
                  className="h-8 w-full px-2 text-xs"
                />
              </div>
            </div>
          </Row>

          {nextStepAllowsCompanion(value.type) && (
            <TaskCompanionSelect
              value={value.companionId}
              onChange={(companionId) => onChange({ ...value, companionId })}
              ownerId={ownerId}
              hideWhenEmpty
              wrap={(select) => <Row label="Junto com">{select}</Row>}
            />
          )}

          {value.type === "WHATSAPP" && (
            <ScheduleWhatsAppToggle
              value={{ enabled: value.autoMessageEnabled, message: value.autoMessage }}
              onChange={(v) => onChange({ ...value, autoMessageEnabled: v.enabled, autoMessage: v.message })}
              disabled={!value.time}
              disabledHint="Escolha um horário para a mensagem poder sair sozinha."
            />
          )}
        </div>
      )}
    </div>
  );
}
