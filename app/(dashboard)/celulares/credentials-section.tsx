"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, Eye, EyeOff, KeyRound, Pencil, Plus, Trash2 } from "lucide-react";
import { Modal } from "@/components/modal";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { SectionCard } from "@/components/section-card";
import { AREA_LABELS } from "@/lib/areas";
import { CREDENTIAL_SYSTEMS, type CredentialRow, type MemberOption } from "@/lib/phone-devices/types";

type Form = { memberId: string; system: string; username: string; password: string; notes: string };
const EMPTY: Form = { memberId: "", system: "Gmail", username: "", password: "", notes: "" };

/** Quanto tempo uma senha fica à mostra na tela depois de revelada. */
const REVEAL_MS = 15_000;

export function CredentialsSection({ credentials, members, search }: { credentials: CredentialRow[]; members: MemberOption[]; search: string }) {
  const router = useRouter();
  const [editing, setEditing] = useState<CredentialRow | "new" | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [revealError, setRevealError] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<CredentialRow | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = q
      ? credentials.filter((c) => [c.memberName, c.memberEmail, c.system, c.username].some((v) => v.toLowerCase().includes(q)))
      : credentials;
    const map = new Map<string, CredentialRow[]>();
    for (const c of filtered) map.set(c.memberId, [...(map.get(c.memberId) ?? []), c]);
    return [...map.values()];
  }, [credentials, search]);

  function openNew() {
    setForm(EMPTY);
    setError(null);
    setEditing("new");
  }
  function openEdit(c: CredentialRow) {
    setForm({ memberId: c.memberId, system: c.system, username: c.username, password: "", notes: c.notes ?? "" });
    setError(null);
    setEditing(c);
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const isNew = editing === "new";
      const body: Record<string, unknown> = { system: form.system, username: form.username, notes: form.notes };
      if (form.password) body.password = form.password; // vazio ao editar = mantém a senha atual
      if (isNew) body.memberId = form.memberId;
      const res = await fetch(isNew ? "/api/member-credentials" : `/api/member-credentials/${(editing as CredentialRow).id}`, {
        method: isNew ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Não foi possível salvar.");
        return;
      }
      setEditing(null);
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  async function reveal(c: CredentialRow) {
    setRevealError(null);
    const res = await fetch(`/api/member-credentials/${c.id}/reveal`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setRevealError(data.error ?? "Não foi possível mostrar a senha.");
      return;
    }
    setRevealed((r) => ({ ...r, [c.id]: data.password }));
    setTimeout(() => hide(c.id), REVEAL_MS);
  }

  function hide(id: string) {
    setRevealed((r) => Object.fromEntries(Object.entries(r).filter(([key]) => key !== id)));
  }

  async function remove() {
    if (!toDelete) return;
    setDeleteError(null);
    const res = await fetch(`/api/member-credentials/${toDelete.id}`, { method: "DELETE" });
    if (!res.ok) {
      setDeleteError("Não foi possível remover.");
      return;
    }
    setToDelete(null);
    router.refresh();
  }

  return (
    <SectionCard
      icon={KeyRound}
      title="Contas e senhas"
      description="Senhas ficam cifradas; ao mostrar uma, o acesso é registrado."
      action={<button type="button" onClick={openNew} className="btn-secondary btn-sm"><Plus className="h-3.5 w-3.5" strokeWidth={2} /> Adicionar conta</button>}
    >

      {revealError && <p className="field-error px-4 pt-3">{revealError}</p>}

      {groups.length === 0 ? (
        <p className="px-6 py-10 text-center text-sm text-neutral-400 dark:text-neutral-500">{credentials.length === 0 ? "Nenhuma conta cadastrada." : "Nenhuma conta encontrada."}</p>
      ) : (
        <div className="divide-y divide-neutral-100 dark:divide-neutral-800">
          {groups.map((rows) => (
            <div key={rows[0].memberId} className="p-4">
              <div className="mb-2">
                <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">{rows[0].memberName}</p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400">{rows[0].memberEmail} · {AREA_LABELS[rows[0].memberArea]}{!rows[0].memberActive && " · inativo"}</p>
              </div>
              <div className="space-y-1.5">
                {rows.map((c) => (
                  <div key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg bg-neutral-50 px-3 py-2 text-sm dark:bg-white/[0.04]">
                    <span className="w-24 shrink-0 text-xs font-semibold text-neutral-500 uppercase dark:text-neutral-400">{c.system}</span>
                    <span className="min-w-0 flex-1 truncate text-neutral-800 dark:text-neutral-200" title={c.username}>{c.username}</span>
                    <span className="flex items-center gap-1.5">
                      <code className="min-w-[7rem] rounded bg-white px-2 py-0.5 text-xs text-neutral-700 dark:bg-neutral-900 dark:text-neutral-300">
                        {c.hasPassword ? (revealed[c.id] ?? "••••••••••") : "sem senha"}
                      </code>
                      {c.hasPassword && (revealed[c.id] !== undefined ? (
                        <>
                          <button type="button" className="icon-btn" aria-label="Copiar senha" onClick={() => navigator.clipboard?.writeText(revealed[c.id]).catch(() => {})}><Copy className="h-3.5 w-3.5" strokeWidth={2} /></button>
                          <button type="button" className="icon-btn" aria-label="Ocultar senha" onClick={() => hide(c.id)}><EyeOff className="h-3.5 w-3.5" strokeWidth={2} /></button>
                        </>
                      ) : (
                        <button type="button" className="icon-btn" aria-label="Mostrar senha" onClick={() => reveal(c)}><Eye className="h-3.5 w-3.5" strokeWidth={2} /></button>
                      ))}
                      <button type="button" className="icon-btn" aria-label="Editar conta" onClick={() => openEdit(c)}><Pencil className="h-3.5 w-3.5" strokeWidth={2} /></button>
                      <button type="button" className="icon-btn" aria-label="Remover conta" onClick={() => { setDeleteError(null); setToDelete(c); }}><Trash2 className="h-3.5 w-3.5" strokeWidth={2} /></button>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {editing && (
        <Modal onClose={() => setEditing(null)} maxWidth="max-w-md">
          <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">{editing === "new" ? "Nova conta" : "Editar conta"}</h2>
          <form className="mt-4 space-y-3" onSubmit={save} autoComplete="off">
            <label className="block">
              <span className="field-label mb-1">Membro</span>
              <select required disabled={editing !== "new"} className="field-input field-select" value={form.memberId} onChange={(e) => setForm({ ...form, memberId: e.target.value })}>
                <option value="">Selecione…</option>
                {members.filter((m) => m.active || m.id === form.memberId).map((m) => <option key={m.id} value={m.id}>{m.name} — {m.email}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="field-label mb-1">Sistema</span>
              <input required list="credential-systems" className="field-input" value={form.system} onChange={(e) => setForm({ ...form, system: e.target.value })} />
              <datalist id="credential-systems">{CREDENTIAL_SYSTEMS.map((s) => <option key={s} value={s} />)}</datalist>
            </label>
            <label className="block">
              <span className="field-label mb-1">E-mail / usuário</span>
              <input required className="field-input" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
            </label>
            <label className="block">
              <span className="field-label mb-1">Senha {editing !== "new" && <span className="font-normal text-neutral-400">(vazio = manter a atual)</span>}</span>
              <input type="password" autoComplete="new-password" className="field-input" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
            </label>
            <label className="block">
              <span className="field-label mb-1">Observações</span>
              <input className="field-input" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </label>
            {error && <p className="field-error">{error}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-secondary" onClick={() => setEditing(null)}>Cancelar</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? "Salvando..." : "Salvar"}</button>
            </div>
          </form>
        </Modal>
      )}

      {toDelete && (
        <ConfirmDialog
          title="Remover conta"
          description={`Remover a conta ${toDelete.system} de ${toDelete.memberName}? A senha cifrada também será apagada.`}
          error={deleteError}
          confirmLabel="Remover"
          onConfirm={remove}
          onClose={() => setToDelete(null)}
        />
      )}
    </SectionCard>
  );
}
