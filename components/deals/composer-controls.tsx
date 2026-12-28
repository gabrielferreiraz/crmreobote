"use client";

/**
 * Peças do formulário de atividade do negócio. Cada pergunta é uma linha, com
 * o rótulo sempre na mesma coluna (no celular, em cima). Nenhum controle tem
 * contorno: o azul aparece só no que a pessoa escolheu, então a resposta salta
 * aos olhos sem precisar ler as opções.
 */

import type { ComponentType, ReactNode } from "react";

/** Aparência única de tudo que se escolhe no formulário (opções, data e hora). */
export const choiceClass = (active: boolean) =>
  active
    ? "bg-brand-light font-semibold text-brand ring-1 ring-brand/40 ring-inset"
    : "bg-neutral-100 text-neutral-700 hover:bg-neutral-200/70 dark:bg-white/[0.05] dark:text-neutral-300 dark:hover:bg-white/[0.09]";

/** Para DatePicker/TimePicker (que são "field-input") ficarem iguais às opções. */
export const pickerClass = (active: boolean) =>
  `h-9 w-full border-transparent px-2.5 text-xs hover:border-transparent coarse:h-11 dark:border-transparent dark:hover:border-transparent ${
    active
      ? "bg-brand-light font-semibold text-brand ring-1 ring-brand/40 ring-inset dark:bg-brand-light dark:text-brand"
      : "bg-neutral-100 dark:bg-white/[0.05]"
  }`;

export function ComposerRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5 sm:grid-cols-[6rem_minmax(0,1fr)] sm:gap-3">
      <span className="text-sm whitespace-nowrap text-neutral-500 sm:pt-2 dark:text-neutral-400">{label}</span>
      <div className="min-w-0 space-y-1.5">{children}</div>
    </div>
  );
}

export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  fill = false,
}: {
  label: string;
  options: { value: T; label: string; icon?: ComponentType<{ className?: string }>; iconSelectedClass?: string }[];
  value: T | string | null;
  onChange: (value: T) => void;
  /** No celular ocupa a linha toda, dividida por igual. */
  fill?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={`flex flex-wrap gap-1.5 ${fill ? "w-full sm:w-auto" : ""}`}
    >
      {options.map((option) => {
        const Icon = option.icon;
        const active = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(option.value)}
            className={`inline-flex min-h-9 items-center justify-center gap-1.5 rounded-md px-3 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none coarse:min-h-11 ${fill ? "flex-1 sm:flex-none" : ""} ${choiceClass(active)}`}
          >
            {Icon && <Icon className={`hidden h-4 w-4 shrink-0 sm:block ${active ? (option.iconSelectedClass ?? "") : "opacity-60"}`} />}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
