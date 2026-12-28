"use client";

/**
 * Seletor "Levar alguém junto" — convida o supervisor da equipe ou outro
 * consultor da mesma equipe pra acompanhar uma Visita/Videochamada (pedido
 * do usuário, 12/2026; ver lib/task-companions.ts). Só faz sentido nesses
 * dois tipos (ver allowsCompanion no servidor, que recusa qualquer outro).
 * Busca a lista elegível uma vez, na montagem — a mesma pra toda a sessão
 * de edição (ela só muda se a equipe do próprio consultor mudar).
 */

import { useEffect, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import { Avatar } from "@/components/avatar";
import { choiceClass } from "@/components/deals/composer-controls";

export function TaskCompanionSelect({
  value,
  onChange,
  ownerId,
  wrap,
}: {
  value: string;
  onChange: (id: string) => void;
  /**
   * Dono da tarefa, quando é DIFERENTE de quem está logado (ex.: Dono/Gerente/
   * Supervisor registrando uma atividade no negócio de outro consultor) — a
   * lista precisa vir da equipe DELE, não da de quem está preenchendo o
   * formulário. Omitido = equipe do próprio usuário logado (caso comum).
   */
  ownerId?: string;
  /** Envolve o seletor (ex.: com o rótulo da linha). */
  wrap?: (select: ReactNode) => ReactNode;
}) {
  const [options, setOptions] = useState<{ id: string; name: string; role: "supervisor" | "teammate" }[] | null>(null);

  useEffect(() => {
    let active = true;
    const url = ownerId ? `/api/tasks/companions?ownerId=${encodeURIComponent(ownerId)}` : "/api/tasks/companions";
    fetch(url)
      .then((res) => (res.ok ? res.json() : []))
      .then((data) => {
        if (active) setOptions(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        if (active) setOptions([]);
      });
    return () => {
      active = false;
    };
  }, [ownerId]);

  if (options === null) {
    const loading = <p className="text-xs text-neutral-400 dark:text-neutral-500">Carregando equipe…</p>;
    return wrap ? wrap(loading) : loading;
  }

  const people = [{ id: "", name: "Ninguém", role: null }, ...options];
  const select =
    options.length === 0 ? (
      <p className="text-xs text-neutral-500 sm:pt-2.5 dark:text-neutral-400">
        O responsável não está em uma equipe, então não há quem convidar.
      </p>
    ) : (
      <div role="radiogroup" aria-label="Levar alguém junto" className="flex flex-wrap gap-1.5">
        {people.map((person) => {
          const active = value === person.id;
          return (
            <button
              key={person.id || "ninguem"}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => onChange(person.id)}
              className={`inline-flex min-h-9 items-center gap-2 rounded-md px-3 py-1 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-brand focus-visible:outline-none coarse:min-h-11 ${choiceClass(active)}`}
            >
              {person.id && <Avatar name={person.name} size="xs" />}
              <span>{person.name}</span>
              {person.role === "supervisor" && (
                <span className="text-xs font-normal text-neutral-500 dark:text-neutral-400">supervisor</span>
              )}
              {active && <Check className="h-4 w-4 text-brand" strokeWidth={2.5} />}
            </button>
          );
        })}
      </div>
    );
  return wrap ? wrap(select) : select;
}
