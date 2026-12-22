"use client";

/**
 * Rodapé do formulário de atividade do negócio: diz em uma ou duas linhas o
 * que o botão vai fazer ("Registra o WhatsApp de agora" / "Agenda visita
 * amanhã, 23/12, às 14:00") ou o que ainda falta — para a pessoa não ter que
 * adivinhar o que acontece ao clicar.
 */

import { AlertCircle, CalendarPlus, CheckCircle2 } from "lucide-react";

export type ComposerSummaryLine = { kind: "record" | "schedule" | "missing" | "error" | "idle"; text: string };

export function ComposerSummary({ lines }: { lines: ComposerSummaryLine[] }) {
  return (
    <ul className="min-w-0 space-y-1" aria-live="polite">
      {lines.map((line, i) => {
        const Icon =
          line.kind === "record" ? CheckCircle2 : line.kind === "schedule" ? CalendarPlus : line.kind === "idle" ? null : AlertCircle;
        const color =
          line.kind === "record"
            ? "text-neutral-700 dark:text-neutral-300"
            : line.kind === "schedule"
              ? "text-neutral-700 dark:text-neutral-300"
              : line.kind === "missing"
                ? "text-amber-700 dark:text-amber-400"
                : line.kind === "error"
                  ? "text-red-600 dark:text-red-400"
                  : "text-neutral-400 dark:text-neutral-500";
        const iconColor =
          line.kind === "record"
            ? "text-emerald-600 dark:text-emerald-400"
            : line.kind === "schedule"
              ? "text-brand"
              : "";
        return (
          <li key={i} className={`flex items-start gap-1.5 text-xs ${color}`}>
            {Icon && <Icon className={`mt-px h-3.5 w-3.5 shrink-0 ${iconColor}`} strokeWidth={2} />}
            <span className="min-w-0">{line.text}</span>
          </li>
        );
      })}
    </ul>
  );
}
