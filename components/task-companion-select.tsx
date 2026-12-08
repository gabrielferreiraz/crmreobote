"use client";

/**
 * Seletor "Levar alguém junto" — convida o supervisor da equipe ou outro
 * consultor da mesma equipe pra acompanhar uma Visita/Videochamada (pedido
 * do usuário, 12/2026; ver lib/task-companions.ts). Só faz sentido nesses
 * dois tipos (ver allowsCompanion no servidor, que recusa qualquer outro).
 * Busca a lista elegível uma vez, na montagem — a mesma pra toda a sessão
 * de edição (ela só muda se a equipe do próprio consultor mudar).
 */

import { useEffect, useState } from "react";
import { Select } from "@/components/select";

export function TaskCompanionSelect({
  value,
  onChange,
  ownerId,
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
    return <p className="field-input flex items-center text-neutral-400 dark:text-neutral-500">Carregando equipe…</p>;
  }

  if (options.length === 0) {
    return (
      <p className="text-xs text-neutral-400 dark:text-neutral-500">
        Sem equipe atribuída — não há supervisor ou colega pra convidar ainda.
      </p>
    );
  }

  return (
    <Select
      value={value}
      onChange={onChange}
      options={[
        { value: "", label: "Ninguém (só eu)" },
        ...options.map((o) => ({ value: o.id, label: o.role === "supervisor" ? `${o.name} (supervisor)` : o.name })),
      ]}
    />
  );
}
