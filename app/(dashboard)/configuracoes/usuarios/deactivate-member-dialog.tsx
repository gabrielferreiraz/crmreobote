"use client";

import { useEffect, useState } from "react";
import { Loader2, Smartphone, Tablet } from "lucide-react";
import { Modal } from "@/components/modal";
import type { DeviceRow } from "@/lib/phone-devices/types";

type Held = Pick<DeviceRow, "id" | "type" | "model" | "imei1" | "imei2" | "notes">;

/**
 * Confirmação de "Desativar usuário". Se a pessoa estiver com celular ou tablet,
 * pergunta se foi devolvido; se sim, libera o(s) aparelho(s) (sem responsável, Disponível)
 * pela API de Celulares e Tablets antes de desativar.
 */
export function DeactivateMemberDialog({
  memberId,
  memberName,
  onConfirm,
  onClose,
}: {
  memberId: string;
  memberName: string;
  /** Faz a desativação em si (PATCH do membro). */
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [held, setHeld] = useState<Held[] | null>(null); // null = carregando
  const [returned, setReturned] = useState<"YES" | "NO" | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/phone-devices")
      .then((r) => (r.ok ? r.json() : { devices: [] }))
      .then((data: { devices?: DeviceRow[] }) => {
        if (alive) setHeld((data.devices ?? []).filter((d) => d.holderMemberId === memberId));
      })
      // Sem acesso a Celulares e Tablets (ou falha de rede): segue sem a pergunta.
      .catch(() => alive && setHeld([]));
    return () => {
      alive = false;
    };
  }, [memberId]);

  async function submit() {
    if (!held) return;
    if (held.length > 0 && returned === null) {
      setError("Informe se o celular/tablet foi devolvido.");
      return;
    }
    setBusy(true);
    setError(null);
    if (returned === "YES") {
      for (const d of held) {
        const res = await fetch(`/api/phone-devices/${d.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ holderMemberId: null, holderName: null, status: "DISPONIVEL" }),
        });
        if (!res.ok) {
          setBusy(false);
          setError(`Não foi possível liberar o aparelho ${d.model}. Nada foi desativado.`);
          return;
        }
      }
    }
    // Observação opcional (ex.: aparelho emprestado a alguém): vai para as Observações de cada aparelho que continua no nome dele.
    const obs = note.trim();
    if (returned === "NO" && obs) {
      for (const d of held) {
        const notes = [d.notes?.trim(), `Ao inativar: ${obs}`].filter(Boolean).join("\n");
        const res = await fetch(`/api/phone-devices/${d.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ notes }),
        });
        if (!res.ok) {
          setBusy(false);
          setError(`Não foi possível salvar a observação do aparelho ${d.model}. Nada foi desativado.`);
          return;
        }
      }
    }
    await onConfirm();
    setBusy(false);
  }

  return (
    <Modal onClose={onClose} maxWidth="max-w-md">
      <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">Desativar {memberName}?</h2>
      <p className="mt-2 text-sm text-neutral-500 dark:text-neutral-400">
        A pessoa perde acesso imediatamente (sessões ativas são encerradas) e a foto de perfil é apagada. Ela fica na aba de inativos e pode ser reativada depois.
      </p>

      {held === null && <p className="mt-4 text-sm text-neutral-400">Verificando aparelhos…</p>}

      {held && held.length > 0 && (
        <div className="mt-4 space-y-3 rounded-lg border border-neutral-200 p-3 dark:border-neutral-800">
          <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">Houve devolução do celular e/ou tablet?</p>
          <ul className="space-y-1">
            {held.map((d) => (
              <li key={d.id} className="flex items-center gap-2 text-sm text-neutral-600 dark:text-neutral-300">
                {d.type === "TABLET" ? <Tablet className="h-4 w-4 text-neutral-400" strokeWidth={2} /> : <Smartphone className="h-4 w-4 text-neutral-400" strokeWidth={2} />}
                {d.model}
                {(d.imei1 ?? d.imei2) && <span className="text-xs text-neutral-400">IMEI …{(d.imei1 ?? d.imei2)!.slice(-6)}</span>}
              </li>
            ))}
          </ul>
          <div className="flex gap-4 text-sm text-neutral-700 dark:text-neutral-300">
            <label className="flex items-center gap-2">
              <input type="radio" name="returned" checked={returned === "YES"} onChange={() => setReturned("YES")} /> Sim, devolveu
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="returned" checked={returned === "NO"} onChange={() => setReturned("NO")} /> Não devolveu
            </label>
          </div>
          {returned === "NO" && (
            <div className="space-y-1">
              <label htmlFor="deactivate-note" className="field-label">Observação <span className="font-normal text-neutral-400">(opcional)</span></label>
              <textarea
                id="deactivate-note"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={300}
                rows={2}
                placeholder="Ex.: aparelho emprestado para fulano"
                className="field-input resize-none"
              />
            </div>
          )}
          <p className="text-xs text-neutral-400">
            {returned === "YES"
              ? "Os aparelhos ficam sem responsável e Disponíveis."
              : returned === "NO"
                ? "Os aparelhos continuam no nome dele, na aba Consultores inativos."
                : "Escolha uma opção para continuar."}
          </p>
        </div>
      )}

      {error && <p className="mt-3 text-sm text-red-600 dark:text-red-400">{error}</p>}

      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={onClose} disabled={busy} className="btn-ghost">Cancelar</button>
        <button type="button" onClick={submit} disabled={busy || held === null} className="btn-primary">
          {busy && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.5} />}
          Desativar
        </button>
      </div>
    </Modal>
  );
}
