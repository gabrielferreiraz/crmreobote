"use client";

import { useEffect, useState } from "react";
import { Check, Eye, EyeOff, Pencil, Smartphone, Tablet, X } from "lucide-react";
import { Modal } from "@/components/modal";
import { STATUS_LABELS, effectiveStatus, type CredentialRow, type DeviceRow } from "@/lib/phone-devices/types";

/** Quanto tempo uma senha fica à mostra depois de revelada. */
const REVEAL_MS = 15_000;

type Data = { devices: DeviceRow[]; credentials: CredentialRow[] };

/** Painel lateral com os celulares, tablets e credenciais de um usuário. */
export function MemberDrawer({ memberId, name, email, onClose }: { memberId: string; name: string; email: string; onClose: () => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function get(url: string) {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) throw new Error();
      return res.json();
    }
    Promise.all([get("/api/phone-devices"), get(`/api/member-credentials?memberId=${encodeURIComponent(memberId)}`)])
      .then(([d, c]) => setData({ devices: (d.devices as DeviceRow[]).filter((x) => x.holderMemberId === memberId), credentials: c.credentials }))
      .catch(() => {
        if (!controller.signal.aborted) setError("Não foi possível carregar as informações.");
      });
    return () => controller.abort();
  }, [memberId]);

  function hide(id: string) {
    setRevealed((r) => Object.fromEntries(Object.entries(r).filter(([key]) => key !== id)));
  }

  async function reveal(id: string) {
    setError(null);
    const res = await fetch(`/api/member-credentials/${id}/reveal`, { method: "POST" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body.error ?? "Não foi possível mostrar a senha.");
      return;
    }
    setRevealed((r) => ({ ...r, [id]: body.password }));
    setTimeout(() => hide(id), REVEAL_MS);
  }

  function startEdit(id: string) {
    setError(null);
    setNewPassword("");
    setEditingId(id);
  }

  function cancelEdit() {
    setEditingId(null);
    setNewPassword("");
  }

  async function savePassword(id: string) {
    if (!newPassword || saving) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/member-credentials/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: newPassword }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? "Não foi possível salvar a senha.");
        return;
      }
      setData((d) => (d ? { ...d, credentials: d.credentials.map((c) => (c.id === id ? (body.credential as CredentialRow) : c)) } : d));
      hide(id);
      cancelEdit();
    } catch {
      setError("Não foi possível salvar a senha.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal onClose={onClose} maxWidth="max-w-md" panelClassName="!fixed !top-0 !right-0 !h-dvh !max-h-none !rounded-none">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">{name}</h2>
          <p className="text-xs break-all text-neutral-500 dark:text-neutral-400">{email}</p>
        </div>
        <button type="button" className="icon-btn" aria-label="Fechar" onClick={onClose}>
          <X className="h-4 w-4" strokeWidth={2} />
        </button>
      </div>

      {error && <p className="field-error mt-4">{error}</p>}
      {!data && !error && <p className="mt-6 text-sm text-neutral-400">Carregando…</p>}

      {data && (
        <>
          <section className="mt-6 space-y-2">
            <h3 className="text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">Celulares e tablets</h3>
            {data.devices.length === 0 && <p className="text-sm text-neutral-400">Nenhum aparelho com este usuário.</p>}
            {data.devices.map((d) => {
              const Icon = d.type === "TABLET" ? Tablet : Smartphone;
              const imei = d.imei1 ?? d.imei2;
              return (
                <div key={d.id} className="rounded-lg bg-neutral-50 px-3 py-2 text-sm dark:bg-white/[0.04]">
                  <p className="flex items-center gap-2 font-medium text-neutral-900 dark:text-neutral-100">
                    <Icon className="h-4 w-4 shrink-0 text-neutral-400" strokeWidth={2} />
                    <span className="min-w-0 flex-1 truncate">{d.model}</span>
                    <span className="text-xs font-normal text-neutral-500 dark:text-neutral-400">{STATUS_LABELS[effectiveStatus(d)]}</span>
                  </p>
                  <div className="mt-1 space-y-0.5 text-xs break-all text-neutral-500 dark:text-neutral-400">
                    {imei && <p>IMEI: {imei}</p>}
                    {d.serial && <p>Série: {d.serial}</p>}
                    {d.line1 && <p>Linha: {d.line1}</p>}
                    {d.notes && <p>Observações: {d.notes}</p>}
                  </div>
                </div>
              );
            })}
          </section>

          <section className="mt-6 space-y-2">
            <h3 className="text-xs font-semibold tracking-wide text-neutral-500 uppercase dark:text-neutral-400">Credenciais</h3>
            {data.credentials.length === 0 && <p className="text-sm text-neutral-400">Nenhuma conta cadastrada.</p>}
            {data.credentials.map((c) => (
              <div key={c.id} className="rounded-lg bg-neutral-50 px-3 py-2 text-sm dark:bg-white/[0.04]">
                <p className="text-xs font-semibold text-neutral-500 uppercase dark:text-neutral-400">{c.system}</p>
                <p className="break-all text-neutral-800 dark:text-neutral-200">{c.username}</p>
                {editingId === c.id ? (
                  <form
                    className="mt-1 flex items-center gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void savePassword(c.id);
                    }}
                  >
                    <input
                      type="password"
                      autoFocus
                      autoComplete="new-password"
                      className="input min-w-0 flex-1 text-xs"
                      placeholder="Nova senha"
                      maxLength={200}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                    />
                    <button type="submit" className="icon-btn" aria-label={`Salvar senha de ${c.system}`} disabled={!newPassword || saving}>
                      <Check className="h-3.5 w-3.5" strokeWidth={2} />
                    </button>
                    <button type="button" className="icon-btn" aria-label="Cancelar" onClick={cancelEdit}>
                      <X className="h-3.5 w-3.5" strokeWidth={2} />
                    </button>
                  </form>
                ) : (
                  <div className="mt-1 flex items-center gap-2">
                    <code className="min-w-0 flex-1 truncate text-xs text-neutral-700 dark:text-neutral-300">
                      {c.hasPassword ? (revealed[c.id] ?? "••••••••••") : "sem senha"}
                    </code>
                    {c.hasPassword && (
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={revealed[c.id] === undefined ? `Mostrar senha de ${c.system}` : `Ocultar senha de ${c.system}`}
                        onClick={() => (revealed[c.id] === undefined ? reveal(c.id) : hide(c.id))}
                      >
                        {revealed[c.id] === undefined ? <Eye className="h-3.5 w-3.5" strokeWidth={2} /> : <EyeOff className="h-3.5 w-3.5" strokeWidth={2} />}
                      </button>
                    )}
                    <button type="button" className="icon-btn" aria-label={`Alterar senha de ${c.system}`} onClick={() => startEdit(c.id)}>
                      <Pencil className="h-3.5 w-3.5" strokeWidth={2} />
                    </button>
                  </div>
                )}
              </div>
            ))}
          </section>
        </>
      )}
    </Modal>
  );
}
