"use client";

/**
 * "E agora?" — aparece depois de concluir a ÚLTIMA tarefa pendente de um
 * negócio em andamento (ver shouldAskNextStepAfterCompletion), para ele não
 * ficar parado sem próxima tarefa. "Agora não" fecha sem criar nada.
 */

import { useState } from "react";
import { CheckCircle2, X } from "lucide-react";
import { Modal } from "@/components/modal";
import { LoadingDots } from "@/components/loading-dots";
import { NextStepPicker } from "@/components/deals/next-step-picker";
import { ComposerSummary, type ComposerSummaryLine } from "@/components/deals/composer-summary";
import { EMPTY_NEXT_STEP, NEXT_STEP_TYPES, describeNextStep, type NextStep } from "@/lib/deals/next-step";

export function NextStepDialog({
  contactName,
  ownerId,
  onSchedule,
  onClose,
}: {
  contactName: string;
  ownerId: string;
  /** Devolve null se agendou, ou o motivo da recusa. */
  onSchedule: (step: NextStep) => Promise<string | null>;
  onClose: () => void;
}) {
  const [step, setStep] = useState<NextStep>(EMPTY_NEXT_STEP);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const summary = step.type ? describeNextStep(step) : null;
  const ready = !!summary?.ready;
  const noun = NEXT_STEP_TYPES.find((t) => t.type === step.type)?.noun;

  const lines: ComposerSummaryLine[] = [];
  if (!summary) lines.push({ kind: "idle", text: "Escolha o que vem a seguir." });
  else lines.push(summary.ready ? { kind: "schedule", text: `Agenda: ${summary.text}` } : { kind: "missing", text: summary.text });
  if (error) lines.push({ kind: "error", text: error });

  async function confirm() {
    if (!ready || saving) return;
    setSaving(true);
    const err = await onSchedule(step);
    setSaving(false);
    setError(err);
  }

  return (
    <Modal onClose={onClose} maxWidth="max-w-xl" mobileSheet>
      <div className="flex items-start gap-3">
        <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" strokeWidth={2} />
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">Tarefa concluída</h2>
          <p className="mt-0.5 text-sm text-neutral-500 dark:text-neutral-400">
            Este negócio ficou sem nada agendado. Qual é o próximo passo?
          </p>
        </div>
        <button type="button" onClick={onClose} className="icon-btn -mt-1 -mr-1 h-8 w-8" aria-label="Fechar">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-5">
        <NextStepPicker
          value={step}
          onChange={(next) => {
            setStep(next);
            setError(null);
          }}
          contactName={contactName}
          ownerId={ownerId}
          title="Próximo passo"
          showNone={false}
        />
      </div>

      <div className="mt-4 border-t border-neutral-200 pt-3 dark:border-neutral-800">
        <ComposerSummary lines={lines} />
      </div>

      <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <button type="button" onClick={onClose} className="btn-secondary min-h-11 sm:min-h-0">
          Agora não
        </button>
        <button type="button" onClick={confirm} disabled={!ready || saving} className="btn-primary min-h-11 sm:min-h-0">
          {saving ? (
            <span className="inline-flex items-center gap-1">
              Agendando
              <LoadingDots />
            </span>
          ) : noun ? (
            `Agendar ${noun}`
          ) : (
            "Agendar"
          )}
        </button>
      </div>
    </Modal>
  );
}
