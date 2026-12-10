"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { MoreVertical, Pencil, Plus, Search, Smartphone, Tablet, Trash2 } from "lucide-react";
import { Modal } from "@/components/modal";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { AREA_LABELS } from "@/lib/areas";
import {
  CHECK_LABELS,
  CONDITION_LABELS,
  STATUS_LABELS,
  TYPE_LABELS,
  type DeviceRow,
  type DeviceStatusValue,
  type MemberOption,
} from "@/lib/phone-devices/types";

const COLUMNS = ["Equipamento", "Identificadores", "Linhas", "Responsável", "Status", "Condição", "Conferência", "Pagamento", "Observações", ""];

const STATUS_STYLE: Record<DeviceStatusValue, string> = {
  DISPONIVEL: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  EM_USO: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
  MANUTENCAO: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  PERDIDO: "bg-red-500/10 text-red-700 dark:text-red-400",
};

type Form = {
  type: string; model: string; brand: string; serial: string; imei1: string; imei2: string; storage: string;
  line1: string; line2: string; status: string; condition: string; inventoryCheck: string;
  holderMemberId: string; holderName: string; deliveredAt: string; accessories: string;
  installmentCount: string; installmentValue: string; installmentsPaid: string; deductFromCommission: boolean;
  paymentNotes: string; context: string; notes: string;
};

const EMPTY: Form = {
  type: "CELULAR", model: "", brand: "", serial: "", imei1: "", imei2: "", storage: "", line1: "", line2: "",
  status: "DISPONIVEL", condition: "BOM", inventoryCheck: "", holderMemberId: "", holderName: "", deliveredAt: "",
  accessories: "", installmentCount: "", installmentValue: "", installmentsPaid: "", deductFromCommission: false,
  paymentNotes: "", context: "", notes: "",
};

function toForm(d: DeviceRow): Form {
  return {
    type: d.type, model: d.model, brand: d.brand ?? "", serial: d.serial ?? "", imei1: d.imei1 ?? "", imei2: d.imei2 ?? "",
    storage: d.storage ?? "", line1: d.line1 ?? "", line2: d.line2 ?? "", status: d.status, condition: d.condition,
    inventoryCheck: d.inventoryCheck ?? "", holderMemberId: d.holderMemberId ?? "", holderName: d.holderName ?? "",
    deliveredAt: d.deliveredAt ?? "", accessories: d.accessories ?? "", installmentCount: d.installmentCount?.toString() ?? "",
    installmentValue: d.installmentValue?.toString() ?? "", installmentsPaid: d.installmentsPaid?.toString() ?? "",
    deductFromCommission: d.deductFromCommission, paymentNotes: d.paymentNotes ?? "", context: d.context ?? "", notes: d.notes ?? "",
  };
}

const money = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function Field({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="field-label mb-1">{label}</span>
      {children}
    </label>
  );
}

export function DevicesView({ devices, members }: { devices: DeviceRow[]; members: MemberOption[] }) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<DeviceRow | "new" | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<DeviceRow | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return devices;
    return devices.filter((d) =>
      [d.model, d.brand, d.serial, d.imei1, d.imei2, d.line1, d.line2, d.holder?.name, d.holderName, d.context]
        .some((v) => v?.toLowerCase().includes(q)),
    );
  }, [devices, search]);

  function openNew() {
    setForm(EMPTY);
    setError(null);
    setEditing("new");
  }
  function openEdit(d: DeviceRow) {
    setForm(toForm(d));
    setError(null);
    setMenuId(null);
    setEditing(d);
  }
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const isNew = editing === "new";
      const res = await fetch(isNew ? "/api/phone-devices" : `/api/phone-devices/${(editing as DeviceRow).id}`, {
        method: isNew ? "POST" : "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, inventoryCheck: form.inventoryCheck || null }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(body.error ?? "Não foi possível salvar.");
        return;
      }
      setEditing(null);
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    if (!toDelete) return;
    setDeleteError(null);
    const res = await fetch(`/api/phone-devices/${toDelete.id}`, { method: "DELETE" });
    if (!res.ok) {
      setDeleteError("Não foi possível remover.");
      return;
    }
    setToDelete(null);
    router.refresh();
  }

  const activeMembers = members.filter((m) => m.active || m.id === form.holderMemberId);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-100 lg:text-2xl">Celulares e Tablets</h1>
          <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">Gerencie o estoque de celulares e tablets corporativos.</p>
        </div>
        <button type="button" onClick={openNew} className="btn-primary">
          <Plus className="h-4 w-4" strokeWidth={2} /> Cadastrar novo
        </button>
      </div>

      <div className="card overflow-hidden p-0">
        <div className="flex items-center justify-between gap-3 border-b border-neutral-100 p-4 dark:border-neutral-800">
          <div className="relative w-full max-w-sm">
            <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-neutral-400" strokeWidth={2} />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por modelo, IMEI, linha, responsável..."
              aria-label="Buscar aparelho"
              className="field-input w-full !pl-9"
            />
          </div>
          <p className="shrink-0 text-xs text-neutral-500 dark:text-neutral-400">{filtered.length} de {devices.length}</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-neutral-100 text-xs tracking-wide text-neutral-500 uppercase dark:border-neutral-800 dark:text-neutral-400">
              <tr>{COLUMNS.map((c, i) => <th key={i} className="px-4 py-3 font-semibold whitespace-nowrap">{c}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={COLUMNS.length} className="px-6 py-14 text-center text-neutral-400 dark:text-neutral-500">
                    <Smartphone className="mx-auto mb-2 h-6 w-6" strokeWidth={1.75} />
                    {devices.length === 0 ? "Nenhum equipamento cadastrado." : "Nenhum equipamento encontrado."}
                  </td>
                </tr>
              ) : (
                filtered.map((d) => {
                  const Icon = d.type === "TABLET" ? Tablet : Smartphone;
                  return (
                    <tr key={d.id} className="align-top">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-light">
                            <Icon className="h-4 w-4 text-brand" strokeWidth={2} />
                          </span>
                          <div className="min-w-0">
                            <p className="font-medium whitespace-nowrap text-neutral-900 dark:text-neutral-100">{d.model}</p>
                            <p className="text-xs text-neutral-500 dark:text-neutral-400">
                              {[TYPE_LABELS[d.type], d.brand, d.storage].filter(Boolean).join(" · ")}
                            </p>
                            {d.serial && <p className="text-xs text-neutral-400">Série {d.serial}</p>}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap text-neutral-600 dark:text-neutral-300">
                        <p>{d.imei1 ? `IMEI 1: ${d.imei1}` : "—"}</p>
                        {d.imei2 && <p>IMEI 2: {d.imei2}</p>}
                      </td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap text-neutral-600 dark:text-neutral-300">
                        <p>{d.line1 ?? "—"}</p>
                        {d.line2 && <p>{d.line2}</p>}
                      </td>
                      <td className="px-4 py-3">
                        {d.holder ? (
                          <div>
                            <p className="font-medium whitespace-nowrap text-neutral-900 dark:text-neutral-100">{d.holder.name}</p>
                            <p className="text-xs text-neutral-500 dark:text-neutral-400">
                              {AREA_LABELS[d.holder.area]}{!d.holder.active && " · inativo"}
                            </p>
                          </div>
                        ) : d.holderName ? (
                          <p className="whitespace-nowrap text-neutral-700 dark:text-neutral-300">{d.holderName}</p>
                        ) : (
                          <span className="text-neutral-400">Livre</span>
                        )}
                        {d.deliveredAt && <p className="text-xs text-neutral-400">Desde {d.deliveredAt.split("-").reverse().join("/")}</p>}
                        {d.accessories && <p className="text-xs text-neutral-400">{d.accessories}</p>}
                      </td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap ${STATUS_STYLE[d.status]}`}>{STATUS_LABELS[d.status]}</span>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap text-neutral-600 dark:text-neutral-300">{CONDITION_LABELS[d.condition]}</td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        {d.inventoryCheck ? (
                          <span className={d.inventoryCheck === "OK" ? "text-emerald-600 dark:text-emerald-400" : "font-medium text-red-600 dark:text-red-400"}>
                            {CHECK_LABELS[d.inventoryCheck]}
                          </span>
                        ) : <span className="text-neutral-400">—</span>}
                      </td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap text-neutral-600 dark:text-neutral-300">
                        {d.installmentCount ? (
                          <>
                            <p>{d.installmentCount}x{d.installmentValue != null ? ` de ${money(d.installmentValue)}` : ""}</p>
                            <p className="text-neutral-400">{d.installmentsPaid ?? 0} de {d.installmentCount} pagas</p>
                          </>
                        ) : <span className="text-neutral-400">—</span>}
                        {d.deductFromCommission && <p className="text-amber-600 dark:text-amber-400">Descontar da comissão</p>}
                        {d.paymentNotes && <p className="text-neutral-400">{d.paymentNotes}</p>}
                      </td>
                      <td className="max-w-[16rem] px-4 py-3 text-xs text-neutral-600 dark:text-neutral-300">
                        {[d.context, d.notes].filter(Boolean).join(" · ") || <span className="text-neutral-400">—</span>}
                      </td>
                      <td className="relative px-4 py-3 text-right">
                        <button type="button" aria-label="Ações" className="icon-btn" onClick={() => setMenuId(menuId === d.id ? null : d.id)}>
                          <MoreVertical className="h-4 w-4" strokeWidth={2} />
                        </button>
                        {menuId === d.id && (
                          <div className="surface-glass-panel absolute top-10 right-4 z-20 w-36 rounded-lg p-1 text-left">
                            <button type="button" onClick={() => openEdit(d)} className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-sm text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800">
                              <Pencil className="h-3.5 w-3.5" strokeWidth={2} /> Editar
                            </button>
                            <button type="button" onClick={() => { setMenuId(null); setDeleteError(null); setToDelete(d); }} className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-sm text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10">
                              <Trash2 className="h-3.5 w-3.5" strokeWidth={2} /> Remover
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editing && (
        <Modal onClose={() => setEditing(null)} maxWidth="max-w-2xl">
          <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">{editing === "new" ? "Novo equipamento" : "Editar equipamento"}</h2>
          <form className="mt-4 space-y-4" onSubmit={save}>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <Field label="Tipo">
                <select className="field-input field-select" value={form.type} onChange={(e) => set("type", e.target.value)}>
                  {Object.entries(TYPE_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </Field>
              <Field label="Modelo *" className="col-span-1 sm:col-span-2">
                <input required className="field-input" value={form.model} onChange={(e) => set("model", e.target.value)} placeholder="Ex.: Realme Note 50" />
              </Field>
              <Field label="Marca"><input className="field-input" value={form.brand} onChange={(e) => set("brand", e.target.value)} /></Field>
              <Field label="Série"><input className="field-input" value={form.serial} onChange={(e) => set("serial", e.target.value)} /></Field>
              <Field label="IMEI 1"><input className="field-input" value={form.imei1} onChange={(e) => set("imei1", e.target.value)} /></Field>
              <Field label="IMEI 2"><input className="field-input" value={form.imei2} onChange={(e) => set("imei2", e.target.value)} /></Field>
              <Field label="Armazenamento"><input className="field-input" value={form.storage} onChange={(e) => set("storage", e.target.value)} placeholder="64GB" /></Field>
              <Field label="Linha 1" className="sm:col-span-2"><input className="field-input" value={form.line1} onChange={(e) => set("line1", e.target.value)} /></Field>
              <Field label="Linha 2" className="sm:col-span-2"><input className="field-input" value={form.line2} onChange={(e) => set("line2", e.target.value)} /></Field>
              <Field label="Status">
                <select className="field-input field-select" value={form.status} onChange={(e) => set("status", e.target.value)}>
                  {Object.entries(STATUS_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </Field>
              <Field label="Condição">
                <select className="field-input field-select" value={form.condition} onChange={(e) => set("condition", e.target.value)}>
                  {Object.entries(CONDITION_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </Field>
              <Field label="Conferência" className="sm:col-span-2">
                <select className="field-input field-select" value={form.inventoryCheck} onChange={(e) => set("inventoryCheck", e.target.value)}>
                  <option value="">Não conferido</option>
                  {Object.entries(CHECK_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </Field>
            </div>

            <div className="grid grid-cols-2 gap-3 border-t border-neutral-100 pt-4 sm:grid-cols-4 dark:border-neutral-800">
              <Field label="Responsável (membro)" className="col-span-2">
                <select className="field-input field-select" value={form.holderMemberId} onChange={(e) => set("holderMemberId", e.target.value)}>
                  <option value="">Livre (sem dono)</option>
                  {activeMembers.map((m) => <option key={m.id} value={m.id}>{m.name} — {AREA_LABELS[m.area]}</option>)}
                </select>
              </Field>
              <Field label="Ou nome (não é membro)" className="col-span-2">
                <input className="field-input" value={form.holderName} onChange={(e) => set("holderName", e.target.value)} />
              </Field>
              <Field label="Entregue em"><input type="date" className="field-input" value={form.deliveredAt} onChange={(e) => set("deliveredAt", e.target.value)} /></Field>
              <Field label="Acessórios" className="col-span-1 sm:col-span-3"><input className="field-input" value={form.accessories} onChange={(e) => set("accessories", e.target.value)} placeholder="Carregador, capa..." /></Field>
            </div>

            <div className="grid grid-cols-2 gap-3 border-t border-neutral-100 pt-4 sm:grid-cols-4 dark:border-neutral-800">
              <Field label="Parcelas"><input type="number" min={0} className="field-input" value={form.installmentCount} onChange={(e) => set("installmentCount", e.target.value)} /></Field>
              <Field label="Valor da parcela"><input inputMode="decimal" className="field-input" value={form.installmentValue} onChange={(e) => set("installmentValue", e.target.value)} placeholder="333,33" /></Field>
              <Field label="Parcelas pagas"><input type="number" min={0} className="field-input" value={form.installmentsPaid} onChange={(e) => set("installmentsPaid", e.target.value)} /></Field>
              <label className="flex items-end gap-2 pb-2 text-sm text-neutral-700 dark:text-neutral-300">
                <input type="checkbox" checked={form.deductFromCommission} onChange={(e) => set("deductFromCommission", e.target.checked)} />
                Descontar da comissão
              </label>
              <Field label="Observação do pagamento" className="col-span-2 sm:col-span-4"><input className="field-input" value={form.paymentNotes} onChange={(e) => set("paymentNotes", e.target.value)} /></Field>
            </div>

            <div className="grid grid-cols-1 gap-3 border-t border-neutral-100 pt-4 sm:grid-cols-2 dark:border-neutral-800">
              <Field label="Contexto"><input className="field-input" value={form.context} onChange={(e) => set("context", e.target.value)} placeholder="Ex.: perdeu o celular" /></Field>
              <Field label="Observações"><input className="field-input" value={form.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
            </div>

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
          title="Remover equipamento"
          description={`Remover ${toDelete.model}${toDelete.imei1 ? ` (${toDelete.imei1})` : ""}? Isso não pode ser desfeito.`}
          error={deleteError}
          confirmLabel="Remover"
          onConfirm={remove}
          onClose={() => setToDelete(null)}
        />
      )}
    </div>
  );
}
