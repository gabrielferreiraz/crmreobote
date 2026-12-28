"use client";

/**
 * "Agendar" — o próximo passo do negócio (ver lib/deals/next-step.ts).
 * No formulário começa fechado, só com "+ Adicionar uma tarefa a mais"; aberto,
 * mostra o tipo (já marcado) e o Quando (atalhos de dia + data + hora; o título
 * é automático). Quando cabe, aparece quem vai junto ou a mensagem automática
 * do WhatsApp. Na janela "E agora?" já vem aberto. Usado no formulário de atividade do
 * negócio (computador e celular) e na janela "E agora?" depois de concluir
 * tarefa.
 */

import { useMemo, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import { Phone, MapPin, Plus, Users2 } from "lucide-react";
import { WhatsAppIcon } from "@/components/icons/whatsapp-icon";
import { DatePicker } from "@/components/date-picker";
import { TimePicker } from "@/components/time-picker";
import { TaskCompanionSelect } from "@/components/task-companion-select";
import { ScheduleWhatsAppToggle } from "@/components/schedule-whatsapp-toggle";
import {
  NEXT_STEP_STORAGE_KEY,
  isNextStepType,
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

const typeButton = "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors";
const typeIdle =
  "border-neutral-200 text-neutral-500 hover:text-neutral-900 dark:border-neutral-800 dark:text-neutral-400 dark:hover:text-white";
const typeOn =
  "border-neutral-400 bg-neutral-100 font-medium text-neutral-900 dark:border-neutral-500 dark:bg-neutral-800 dark:text-white";
const textButton = "text-xs underline-offset-4 hover:underline";

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <span className="block text-xs font-medium text-neutral-500 dark:text-neutral-400">{label}</span>
      {children}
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
  defaultType,
}: {
  value: NextStep;
  onChange: (next: NextStep) => void;
  contactName: string;
  /** Responsável do negócio — a lista de "levar alguém junto" vem da equipe dele. */
  ownerId: string;
  title?: string;
  /** No formulário dá para desistir ("Não agendar"); na janela pós-conclusão quem pula é "Agora não". */
  showNone?: boolean;
  /** Tipo que já vem marcado ao abrir (ex.: a aba aberta). */
  defaultType?: string;
}) {
  // Lido do navegador sem setState em efeito; no servidor é sempre null (ordem padrão).
  const lastUsed = useSyncExternalStore(subscribeNothing, readLastNextStepType, () => null);
  const types = useMemo(() => orderedNextStepTypes(lastUsed), [lastUsed]);
  function pickType(type: NextStepType | null) {
    onChange(withNextStepType(value, type, contactName));
  }

  const initialType = isNextStepType(defaultType) ? defaultType : types[0].type;

  /** Na janela "E agora?" dá para escolher o dia antes do tipo: vale o padrão. */
  function setWhen(patch: { date?: string; time?: string }) {
    if (value.type) return onChange({ ...value, ...patch });
    if (!patch.date && !patch.time) return;
    onChange({ ...withNextStepType(value, initialType, contactName), ...patch });
  }

  if (showNone && !value.type) {
    return (
      <button
        type="button"
        onClick={() => pickType(initialType)}
        className="inline-flex min-h-9 items-center gap-1.5 text-sm font-medium text-brand hover:underline"
      >
        <Plus className="h-4 w-4" strokeWidth={2.25} />
        Adicionar uma tarefa a mais
      </button>
    );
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
                className={`${typeButton} ${active ? typeOn : typeIdle}`}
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

      <ScheduleFields
        label="Quando"
        type={value.type}
        value={value}
        onChange={onChange}
        onWhen={setWhen}
        ownerId={ownerId}
      />
    </div>
  );
}

/**
 * Data e hora (atalhos + calendário) e, conforme o tipo, quem vai junto ou a
 * mensagem automática do WhatsApp. É o "Prazo" do registro e o "Quando" da
 * tarefa a mais.
 */
export function ScheduleFields({
  label,
  type,
  value,
  onChange,
  onWhen,
  ownerId,
}: {
  label: string;
  type: string | null;
  value: NextStep;
  onChange: (next: NextStep) => void;
  /** Mudou o dia ou a hora. */
  onWhen: (patch: { date?: string; time?: string }) => void;
  ownerId: string;
}) {
  // Recalculado a cada render: a tela pode ficar aberta de um dia para o outro.
  const quickDates = quickNextStepDates();
  const stepType = isNextStepType(type) ? type : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-x-2 gap-y-2">
        <Field label={label}>
          <div className="w-40">
            <DatePicker
              value={value.date}
              onChange={(date) => onWhen({ date })}
              placeholder="Escolher data"
              className="h-8 w-full px-2 text-xs"
            />
          </div>
        </Field>
        <Field label="Horário">
          <div className="w-28">
            <TimePicker
              value={value.time}
              onChange={(time) => onWhen({ time })}
              placeholder={nextStepNeedsTime(stepType) ? "--:--" : "Sem hora"}
              className="h-8 w-full px-2 text-xs"
            />
          </div>
        </Field>
        <div className="flex h-8 items-center gap-3 pl-1">
          {quickDates.slice(0, 2).map((d) => (
            <button
              key={d.date}
              type="button"
              onClick={() => onWhen({ date: d.date })}
              aria-pressed={value.date === d.date}
              className={`${textButton} ${
                value.date === d.date ? "font-semibold text-neutral-900 dark:text-white" : "text-brand"
              }`}
            >
              {d.label}
            </button>
          ))}
          {(value.date || value.time) && (
            <button
              type="button"
              onClick={() => onChange({ ...value, date: "", time: "", autoMessageEnabled: false })}
              className={`${textButton} text-neutral-500 dark:text-neutral-400`}
            >
              Limpar
            </button>
          )}
        </div>
      </div>

      {stepType && nextStepAllowsCompanion(stepType) && (
        <TaskCompanionSelect
          value={value.companionId}
          onChange={(companionId) => onChange({ ...value, companionId })}
          ownerId={ownerId}
          hideWhenEmpty
          wrap={(select) => (
            <Field label="Junto com">
              <div className="max-w-xs">{select}</div>
            </Field>
          )}
        />
      )}

      {stepType === "WHATSAPP" && (
        <ScheduleWhatsAppToggle
          value={{ enabled: value.autoMessageEnabled, message: value.autoMessage }}
          onChange={(v) => onChange({ ...value, autoMessageEnabled: v.enabled, autoMessage: v.message })}
          disabled={!value.time}
          disabledHint="Escolha um horário para a mensagem poder sair sozinha."
        />
      )}
    </div>
  );
}
