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

import { useMemo, useSyncExternalStore, type ComponentType } from "react";
import { Phone, MapPin, Plus, Users2 } from "lucide-react";
import { WhatsAppIcon } from "@/components/icons/whatsapp-icon";
import { DatePicker } from "@/components/date-picker";
import { ComposerRow, Segmented, choiceClass, pickerClass } from "@/components/deals/composer-controls";
import { TimePicker } from "@/components/time-picker";
import { TaskCompanionSelect } from "@/components/task-companion-select";
import { ScheduleWhatsAppToggle } from "@/components/schedule-whatsapp-toggle";
import {
  NEXT_STEP_STORAGE_KEY,
  allowsAutoMessage,
  isPastNextStep,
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
  return () => { };
}

const typeButton = "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md px-3 text-xs transition-colors coarse:h-11";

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
        Adicionar mais uma tarefa
      </button>
    );
  }

  return (
    <div className="space-y-3">
      <ComposerRow label={title}>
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
                className={`${typeButton} ${choiceClass(active)}`}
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
              className="h-9 px-2 text-xs font-medium text-neutral-500 underline-offset-2 hover:text-neutral-800 hover:underline dark:text-neutral-400 dark:hover:text-neutral-200"
            >
              Não agendar
            </button>
          )}
        </div>
      </ComposerRow>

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
      <ComposerRow label={label}>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            label="Dia"
            options={quickDates.slice(0, 2).map((d) => ({ value: d.date, label: d.label }))}
            value={value.date}
            onChange={(date) => onWhen({ date })}
          />
          <div className="w-36">
            <DatePicker
              value={value.date}
              onChange={(date) => onWhen({ date })}
              placeholder="Outra data"
              className={pickerClass(Boolean(value.date) && !quickDates.slice(0, 2).some((d) => d.date === value.date))}
            />
          </div>
          <div className="w-28">
            <TimePicker
              value={value.time}
              onChange={(time) => onWhen({ time })}
              placeholder={nextStepNeedsTime(stepType) ? "Horário" : "Sem hora"}
              className={pickerClass(Boolean(value.time))}
            />
          </div>
          {(value.date || value.time) && (
            <button
              type="button"
              onClick={() => onChange({ ...value, date: "", time: "", autoMessageEnabled: false })}
              className="h-9 px-1 text-xs text-neutral-500 underline-offset-4 hover:underline dark:text-neutral-400"
            >
              Limpar
            </button>
          )}
        </div>
      </ComposerRow>

      {stepType && nextStepAllowsCompanion(stepType) && (
        <TaskCompanionSelect
          value={value.companionId}
          onChange={(companionId) => onChange({ ...value, companionId })}
          ownerId={ownerId}
          wrap={(select) => (
            <ComposerRow label="Levar junto">
              {select}
              {value.companionId && !value.date && (
                <p className="text-xs text-amber-600 dark:text-amber-400">Marque a data para o convite valer.</p>
              )}
            </ComposerRow>
          )}
        />
      )}

      {/* Horário que já passou não oferece envio. Se a pessoa já tinha ligado, a linha
          fica para ela ver o aviso, em vez de a mensagem sumir calada. */}
      {allowsAutoMessage({ ...value, type: stepType }) && (value.autoMessageEnabled || !isPastNextStep(value)) && (
        <ComposerRow label="Mensagem">
          <ScheduleWhatsAppToggle
            value={{ enabled: value.autoMessageEnabled, message: value.autoMessage }}
            onChange={(v) => onChange({ ...value, autoMessageEnabled: v.enabled, autoMessage: v.message })}
            disabled={!value.time}
            disabledHint="Escolha um horário para a mensagem poder sair sozinha."
          />
        </ComposerRow>
      )}
    </div>
  );
}
