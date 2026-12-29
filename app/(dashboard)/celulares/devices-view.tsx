"use client";

import { useMemo, useState } from "react";
import { PHONE_MODELS, canonicalModel } from "@/lib/phone-devices/models";
import { useRouter } from "next/navigation";
import { CardSim, ChevronDown, KeyRound, MoreVertical, Pencil, Plus, Search, Smartphone, Tablet, Trash2, UserX } from "lucide-react";
import { Modal } from "@/components/modal";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { SectionCard } from "@/components/section-card";
import { AREA_LABELS } from "@/lib/areas";
import {
  CHECK_LABELS,
  CONDITION_LABELS,
  effectiveStatus,
  STATUS_LABELS,
  HOLDER_KIND_LABELS,
  TYPE_LABELS,
  type CredentialRow,
  type DeviceRow,
  type DeviceStatusValue,
  type MemberOption,
} from "@/lib/phone-devices/types";
import { CredentialsSection } from "./credentials-section";
import { EmployeesPhones } from "./employees-phones";
import { ChipsSection, listChips } from "./chips-section";
import { applyStatus, StatusFilter, type StatusFilterValue } from "./status-filter";

const STATUS_STYLE: Record<DeviceStatusValue, string> = {
  DISPONIVEL: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  EM_USO: "bg-blue-500/10 text-blue-700 dark:text-blue-400",
  MANUTENCAO: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  PERDIDO: "bg-red-500/10 text-red-700 dark:text-red-400",
};

type Form = {
  type: string; model: string; brand: string; serial: string; imei1: string; imei2: string; storage: string;
  line1: string; line2: string; status: string; condition: string; inventoryCheck: string;
  holderKind: string; holderMemberId: string; holderName: string; deliveredAt: string; accessories: string;
  deductFromCommission: boolean;
  paymentNotes: string; context: string; notes: string;
};

const EMPTY: Form = {
  type: "CELULAR", model: "", brand: "", serial: "", imei1: "", imei2: "", storage: "", line1: "", line2: "",
  status: "DISPONIVEL", condition: "BOM", inventoryCheck: "", holderKind: "COLABORADOR", holderMemberId: "", holderName: "", deliveredAt: "",
  accessories: "", deductFromCommission: false,
  paymentNotes: "", context: "", notes: "",
};

function toForm(d: DeviceRow): Form {
  return {
    type: d.type, model: d.model, brand: d.brand ?? "", serial: d.serial ?? "", imei1: d.imei1 ?? "", imei2: d.imei2 ?? "",
    storage: d.storage ?? "", line1: d.line1 ?? "", line2: d.line2 ?? "", status: d.status, condition: d.condition,
    inventoryCheck: d.inventoryCheck ?? "", holderKind: d.holderKind ?? "COLABORADOR", holderMemberId: d.holderMemberId ?? "", holderName: d.holderName ?? "",
    deliveredAt: d.deliveredAt ?? "", accessories: d.accessories ?? "",
    deductFromCommission: d.deductFromCommission, paymentNotes: d.paymentNotes ?? "", context: d.context ?? "", notes: d.notes ?? "",
  };
}

function Field({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="field-label mb-1">{label}</span>
      {children}
    </label>
  );
}


function Holder({ d }: { d: DeviceRow }) {
  // Titular inativo aparece só em "Consultores inativos"; aqui ficam o aparelho, a linha e o status.
  if (d.holder && !d.holder.active) return <span className="text-neutral-400">—</span>;
  if (d.holder) {
    return (
      <div className="min-w-0">
        <p className="truncate font-medium text-neutral-900 dark:text-neutral-100">{d.holder.name}</p>
        <p className="truncate text-xs text-neutral-500 dark:text-neutral-400">{d.holder.email}</p>
        <p className="text-xs text-neutral-400">{AREA_LABELS[d.holder.area]}</p>
      </div>
    );
  }
  if (d.holderName) return <p className="text-neutral-700 dark:text-neutral-300">{d.holderName}</p>;
  return <span className="text-neutral-400">Sem responsável</span>;
}

const displayStatus = effectiveStatus;

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-neutral-400">{label}</dt>
      <dd className="text-sm text-neutral-700 dark:text-neutral-300">{children}</dd>
    </div>
  );
}

function DeviceSection({
  kind,
  title,
  devices,
  total,
  onEdit,
  onDelete,
}: {
  kind: "TABLET" | "CELULAR";
  /** Título do cartão; sem ele, o nome do tipo. */
  title?: string;
  devices: DeviceRow[];
  total: number;
  onEdit: (d: DeviceRow) => void;
  onDelete: (d: DeviceRow) => void;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [menuId, setMenuId] = useState<string | null>(null);
  const isTablet = kind === "TABLET";
  const Icon = isTablet ? Tablet : Smartphone;
  const columns = isTablet ? ["Equipamento", "Responsável", "Observação", "Status", ""] : ["Equipamento", "Responsável", "Linhas", "Status", ""];

  return (
    <SectionCard icon={Icon} title={title ?? (isTablet ? "Tablets" : "Celulares")} count={devices.length === total ? total : `${devices.length} de ${total}`}>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-neutral-100 text-xs tracking-wide text-neutral-500 uppercase dark:border-neutral-800 dark:text-neutral-400">
            <tr>{columns.map((c, i) => <th key={i} className="px-4 py-2.5 font-semibold whitespace-nowrap">{c}</th>)}</tr>
          </thead>
          <tbody>
            {devices.length === 0 ? (
              <tr><td colSpan={columns.length} className="px-6 py-10 text-center text-neutral-400 dark:text-neutral-500">{total === 0 ? "Nenhum cadastrado." : "Nenhum encontrado."}</td></tr>
            ) : devices.map((d) => {
              const open = openId === d.id;
              return (
                <FragmentRow key={d.id}>
                  <tr className="border-b border-neutral-100 align-top last:border-0 dark:border-neutral-800">
                    <td className="px-4 py-3">
                      <button type="button" onClick={() => setOpenId(open ? null : d.id)} className="flex items-start gap-2 text-left" aria-expanded={open}>
                        <ChevronDown className={`mt-0.5 h-4 w-4 shrink-0 text-neutral-400 transition-transform ${open ? "" : "-rotate-90"}`} strokeWidth={2} />
                        <span className="min-w-0">
                          <span className="block font-medium text-neutral-900 dark:text-neutral-100">
                            {isTablet ? (d.serial ?? (d.imei1 ? `IMEI ${d.imei1}` : d.model)) : d.model}
                          </span>
                          <span className="block text-xs text-neutral-500 dark:text-neutral-400">
                            {isTablet ? [d.storage, d.imei1 && d.serial ? `IMEI ${d.imei1}` : null].filter(Boolean).join(" · ") || "—" : d.imei2 ? `IMEI 2: ${d.imei2}` : d.imei1 ? `IMEI: ${d.imei1}` : "Sem IMEI"}
                          </span>
                        </span>
                      </button>
                    </td>
                    <td className="max-w-[16rem] px-4 py-3"><Holder d={d} /></td>
                    <td className={`px-4 py-3 text-xs text-neutral-600 dark:text-neutral-300 ${isTablet ? "max-w-[16rem]" : "whitespace-nowrap"}`}>
                      {isTablet ? (
                        d.notes ? <p className={d.notes.startsWith("Não achou") ? "font-medium text-red-600 dark:text-red-400" : undefined}>{d.notes}</p> : <span className="text-neutral-400">—</span>
                      ) : (
                        <>
                          <p>{d.line1 ?? "—"}</p>
                          {d.line2 && <p>{d.line2}</p>}
                        </>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap ${STATUS_STYLE[displayStatus(d)]}`}>{STATUS_LABELS[displayStatus(d)]}</span>
                      {!isTablet && d.inventoryCheck === "NAO_ACHOU" && <p className="mt-1 text-xs font-medium text-red-600 dark:text-red-400">Não achou</p>}
                    </td>
                    <td className="relative px-4 py-3 text-right">
                      <button type="button" aria-label="Ações" className="icon-btn" onClick={() => setMenuId(menuId === d.id ? null : d.id)}>
                        <MoreVertical className="h-4 w-4" strokeWidth={2} />
                      </button>
                      {menuId === d.id && (
                        <div className="surface-glass-panel absolute top-10 right-4 z-20 w-36 rounded-lg p-1 text-left">
                          <button type="button" onClick={() => { setMenuId(null); onEdit(d); }} className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-sm text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800">
                            <Pencil className="h-3.5 w-3.5" strokeWidth={2} /> Editar
                          </button>
                          <button type="button" onClick={() => { setMenuId(null); onDelete(d); }} className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-sm text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10">
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={2} /> Remover
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                  {open && (
                    <tr className="border-b border-neutral-100 bg-neutral-50/60 last:border-0 dark:border-neutral-800 dark:bg-white/[0.03]">
                      <td colSpan={columns.length} className="px-4 py-3">
                        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 sm:grid-cols-3 lg:grid-cols-4">
                          <Detail label="Condição">{CONDITION_LABELS[d.condition]}</Detail>
                          <Detail label="Conferência">{d.inventoryCheck ? CHECK_LABELS[d.inventoryCheck] : "Não conferido"}</Detail>
                          {d.brand && <Detail label="Marca">{d.brand}</Detail>}
                          {d.serial && <Detail label="Série">{d.serial}</Detail>}
                          {d.imei1 && <Detail label="IMEI 1">{d.imei1}</Detail>}
                          {d.imei2 && <Detail label="IMEI 2">{d.imei2}</Detail>}
                          {isTablet && d.line1 && <Detail label="Linha">{d.line1}</Detail>}
                          {!isTablet && d.storage && <Detail label="Armazenamento">{d.storage}</Detail>}
                          {d.deliveredAt && <Detail label="Entregue em">{d.deliveredAt.split("-").reverse().join("/")}</Detail>}
                          {d.accessories && <Detail label="Acessórios">{d.accessories}</Detail>}
                          {d.deductFromCommission && <Detail label="Comissão">Descontar da comissão</Detail>}
                          {d.paymentNotes && <Detail label="Obs. do pagamento">{d.paymentNotes}</Detail>}
                          {d.context && <Detail label="Contexto">{d.context}</Detail>}
                          {d.notes && <Detail label="Observações">{d.notes}</Detail>}
                        </dl>
                      </td>
                    </tr>
                  )}
                </FragmentRow>
              );
            })}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
}

// Fragment com key (o <> curto não aceita key).
function FragmentRow({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}

/** Colaboradores (consultores): um cartão por modelo de celular. */
function CollaboratorsPhones({ phones: allMatching, allPhones, onEdit, onDelete }: { phones: DeviceRow[]; allPhones: DeviceRow[]; onEdit: (d: DeviceRow) => void; onDelete: (d: DeviceRow) => void }) {
  const [status, setStatus] = useState<StatusFilterValue>("TODOS");
  const phones = applyStatus(allMatching, status);
  return (
    <section className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">Colaboradores</h1>
        <p className="text-sm text-neutral-500 dark:text-neutral-400">Consultores, separados por modelo de celular.</p>
      </div>
      <StatusFilter devices={allMatching} value={status} onChange={setStatus} />
      {phones.length === 0 ? (
        <DeviceSection kind="CELULAR" devices={[]} total={allPhones.length} onEdit={onEdit} onDelete={onDelete} />
      ) : groupByModel(phones).map(([model, list]) => isCountOnly(list) ? (
        <ModelCountCard key={model} model={model} devices={list} onRemove={onDelete} />
      ) : (
        <DeviceSection key={model} kind="CELULAR" title={model} devices={list} total={allPhones.filter((d) => d.model.trim() === model).length} onEdit={onEdit} onDelete={onDelete} />
      ))}
    </section>
  );
}

/** Modelo controlado só por quantidade: nenhum aparelho do grupo tem IMEI ou número de série. */
function isCountOnly(list: DeviceRow[]): boolean {
  return list.every((d) => !d.imei1 && !d.imei2 && !d.serial);
}

/** Cartão só com a quantidade (e, se houver, com quem estão). Mesmo SectionCard dos outros. */
function ModelCountCard({ model, devices, onRemove }: { model: string; devices: DeviceRow[]; onRemove: (d: DeviceRow) => void }) {
  // Retira uma unidade sem dono (a de quem está com alguém só sai pela ficha da pessoa).
  const removable = devices.find((d) => !d.holderMemberId && !d.holderName);
  return (
    <SectionCard icon={Smartphone} title={model} count={devices.length}>
      <div className="flex items-baseline gap-2 p-6">
        <span className="text-3xl font-semibold text-neutral-900 dark:text-neutral-100">{devices.length}</span>
        <span className="text-sm text-neutral-500 dark:text-neutral-400">{devices.length === 1 ? "celular" : "celulares"}</span>
        <button
          type="button"
          disabled={!removable}
          onClick={() => removable && onRemove(removable)}
          className="icon-btn-labeled ml-auto hover:text-red-600 disabled:opacity-40 dark:hover:text-red-400"
          title={removable ? "Retirar 1 celular deste modelo" : "Todos estão com alguém — remova pela ficha da pessoa"}
        >
          <Trash2 className="h-3.5 w-3.5" strokeWidth={2} /> Retirar 1
        </button>
      </div>
    </SectionCard>
  );
}

/** Um grupo por modelo, em ordem alfabética. */
function groupByModel(list: DeviceRow[]): [string, DeviceRow[]][] {
  const map = new Map<string, DeviceRow[]>();
  for (const d of list) {
    const model = d.model.trim();
    map.set(model, [...(map.get(model) ?? []), d]);
  }
  return [...map].sort(([a], [b]) => a.localeCompare(b, "pt-BR", { numeric: true }));
}

type SectionKey = "TABLETS" | "CELULARES" | "CHIPS" | "CREDENCIAIS" | "INATIVOS";

const SECTIONS: { key: SectionKey; label: string; icon: typeof Tablet; count: (d: DeviceRow[], c: CredentialRow[], m: MemberOption[]) => number | null }[] = [
  { key: "TABLETS", label: "Tablets", icon: Tablet, count: (d) => d.filter((x) => x.type === "TABLET").length },
  { key: "CELULARES", label: "Celulares", icon: Smartphone, count: (d) => d.filter((x) => x.type === "CELULAR").length },
  { key: "CHIPS", label: "Chips", icon: CardSim, count: (d) => listChips(d).length },
  { key: "CREDENCIAIS", label: "Credenciais", icon: KeyRound, count: (_d, c) => c.length },
  { key: "INATIVOS", label: "Consultores inativos", icon: UserX, count: (_d, _c, m) => m.filter((x) => !x.active).length },
];

/** Consultores inativos (OrganizationUser.active = false) com os aparelhos e contas que ainda estão no nome deles. */
function InactiveConsultantsSection({ members, devices, credentials, search }: { members: MemberOption[]; devices: DeviceRow[]; credentials: CredentialRow[]; search: string }) {
  const groups = useMemo(() => {
    const map = new Map<string, { id: string; name: string; email: string; area: keyof typeof AREA_LABELS; devices: DeviceRow[]; credentials: CredentialRow[] }>();
    for (const m of members) {
      if (!m.active) map.set(m.id, { id: m.id, name: m.name, email: m.email, area: m.area, devices: [], credentials: [] });
    }
    for (const d of devices) if (d.holder) map.get(d.holder.id)?.devices.push(d);
    for (const c of credentials) map.get(c.memberId)?.credentials.push(c);
    const q = search.trim().toLowerCase();
    return [...map.values()]
      .filter((g) => !q || `${g.name} ${g.email}`.toLowerCase().includes(q))
      .sort((x, y) => x.name.localeCompare(y.name, "pt-BR"));
  }, [members, devices, credentials, search]);

  return (
    <SectionCard icon={UserX} title="Consultores inativos" description="Todos os consultores inativos, com os aparelhos e contas que ainda estão no nome deles." count={groups.length}>
      {groups.length === 0 ? (
        <div className="p-8 text-center text-sm text-neutral-500 dark:text-neutral-400">Nenhum consultor inativo.</div>
      ) : (
        <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
          {groups.map((g) => (
            <li key={g.id} className="space-y-2 p-4">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{g.name}</span>
                <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">Inativo</span>
                <span className="text-xs text-neutral-500 dark:text-neutral-400">{g.email} · {AREA_LABELS[g.area]}</span>
              </div>
              {g.devices.length > 0 && (
                <ul className="space-y-1">
                  {g.devices.map((d) => (
                    <li key={d.id} className="flex flex-wrap items-center gap-2 text-sm text-neutral-700 dark:text-neutral-300">
                      {d.type === "TABLET" ? <Tablet className="h-4 w-4 text-neutral-400" strokeWidth={2} /> : <Smartphone className="h-4 w-4 text-neutral-400" strokeWidth={2} />}
                      <span>{d.model}</span>
                      {d.imei1 && <span className="text-xs text-neutral-500">IMEI {d.imei1}</span>}
                      {d.line1 && <span className="text-xs text-neutral-500">{d.line1}</span>}
                      <span className="text-xs text-neutral-500">· {STATUS_LABELS[d.status]}</span>
                    </li>
                  ))}
                </ul>
              )}
              {g.credentials.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {g.credentials.map((c) => (
                    <span key={c.id} title={c.username} className="inline-flex items-center gap-1 rounded-md bg-neutral-100 px-2 py-0.5 text-xs text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                      <KeyRound className="h-3 w-3" strokeWidth={2} /> {c.system}
                    </span>
                  ))}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

export function DevicesView({ devices, members, credentials, inactiveDevices }: { devices: DeviceRow[]; members: MemberOption[]; credentials: CredentialRow[]; inactiveDevices: DeviceRow[] }) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [section, setSection] = useState<SectionKey>("TABLETS");
  const [tabletStatus, setTabletStatus] = useState<StatusFilterValue>("TODOS");
  const [editing, setEditing] = useState<DeviceRow | "new" | null>(null);
  const [form, setForm] = useState<Form>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<DeviceRow | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return devices;
    return devices.filter((d) =>
      [d.model, d.brand, d.serial, d.imei1, d.imei2, d.line1, d.line2, d.holder?.name, d.holder?.email, d.holderName, d.context]
        .some((v) => v?.toLowerCase().includes(q)),
    );
  }, [devices, search]);

  function openNew(type: "CELULAR" | "TABLET") {
    setForm({ ...EMPTY, type });
    setError(null);
    setEditing("new");
  }
  function openEdit(d: DeviceRow) {
    setForm(toForm(d));
    setError(null);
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
  const tablets = filtered.filter((d) => d.type === "TABLET");
  const phones = filtered.filter((d) => d.type === "CELULAR" && d.holderKind !== "FUNCIONARIO");
  const employeePhones = filtered.filter((d) => d.type === "CELULAR" && d.holderKind === "FUNCIONARIO");
  // Conta de quem está inativo aparece só em "Consultores inativos", nunca em Credenciais.
  const activeCredentials = credentials.filter((c) => c.memberActive);
  const allPhones = devices.filter((d) => d.type === "CELULAR" && d.holderKind !== "FUNCIONARIO");
  const askDelete = (d: DeviceRow) => { setDeleteError(null); setToDelete(d); };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-100 lg:text-2xl">Celulares e Tablets</h1>
          <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">Aparelhos, linhas e contas da equipe.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={() => openNew("TABLET")} className="btn-secondary"><Plus className="h-4 w-4" strokeWidth={2} /> Tablet</button>
          <button type="button" onClick={() => openNew("CELULAR")} className="btn-primary"><Plus className="h-4 w-4" strokeWidth={2} /> Celular</button>
        </div>
      </div>

      <div className="relative max-w-md">
        <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-neutral-400" strokeWidth={2} />
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar por modelo, IMEI, linha, pessoa ou e-mail..." aria-label="Buscar" className="field-input w-full !pl-9" />
      </div>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <nav aria-label="Seções" className="flex gap-1 overflow-x-auto rounded-xl border border-neutral-200 bg-white p-1.5 lg:sticky lg:top-4 lg:w-56 lg:shrink-0 lg:flex-col lg:overflow-visible dark:border-neutral-800 dark:bg-neutral-900">
          {SECTIONS.map(({ key, label, icon: Icon, count }) => (
            <button
              key={key}
              type="button"
              onClick={() => setSection(key)}
              aria-current={section === key ? "page" : undefined}
              className={`flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors lg:w-full ${section === key ? "bg-brand-light text-brand" : "text-neutral-600 hover:bg-neutral-50 dark:text-neutral-300 dark:hover:bg-neutral-800"}`}
            >
              <Icon className="h-4 w-4 shrink-0" strokeWidth={2} />
              <span className="flex-1 whitespace-nowrap">{label}</span>
              {count(devices, activeCredentials, members) !== null && <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">{count(devices, activeCredentials, members)}</span>}
            </button>
          ))}
        </nav>

        <div className="min-w-0 flex-1 space-y-6">
          {section === "TABLETS" && <StatusFilter devices={tablets} value={tabletStatus} onChange={setTabletStatus} />}
          {section === "TABLETS" && <DeviceSection kind="TABLET" devices={applyStatus(tablets, tabletStatus)} total={devices.filter((d) => d.type === "TABLET").length} onEdit={openEdit} onDelete={(d) => { setDeleteError(null); setToDelete(d); }} />}
          {section === "CELULARES" && (
            <div className="space-y-8">
              <CollaboratorsPhones phones={phones} allPhones={allPhones} onEdit={openEdit} onDelete={askDelete} />
              <EmployeesPhones devices={employeePhones} onEdit={openEdit} />
            </div>
          )}
          {section === "CHIPS" && <ChipsSection devices={devices} search={search} />}
          {section === "CREDENCIAIS" && <CredentialsSection credentials={activeCredentials} members={members} search={search} />}
          {section === "INATIVOS" && <InactiveConsultantsSection members={members} devices={inactiveDevices} credentials={credentials} search={search} />}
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
                <input required className="field-input" list="phone-models" value={form.model} onChange={(e) => set("model", e.target.value)} onBlur={() => set("model", canonicalModel(form.model))} placeholder="Escolha ou digite" />
                <datalist id="phone-models">
                  {PHONE_MODELS.map((m) => <option key={m} value={m} />)}
                </datalist>
              </Field>
              <Field label="IMEI" className="sm:col-span-2"><input className="field-input" value={form.imei1 || form.imei2} onChange={(e) => (form.imei1 || !form.imei2 ? set("imei1", e.target.value) : set("imei2", e.target.value))} /></Field>
              <Field label="Linha" className="sm:col-span-4"><input className="field-input" value={form.line1} onChange={(e) => set("line1", e.target.value)} /></Field>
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
            </div>

            <div className="grid grid-cols-2 gap-3 border-t border-neutral-100 pt-4 sm:grid-cols-4 dark:border-neutral-800">
              <Field label="Quem usa" className="col-span-2 sm:col-span-4">
                <select className="field-input field-select" value={form.holderKind} onChange={(e) => set("holderKind", e.target.value)}>
                  {Object.entries(HOLDER_KIND_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </Field>
              <Field label="Responsável (membro)" className="col-span-2">
                <select className="field-input field-select" value={form.holderMemberId} onChange={(e) => set("holderMemberId", e.target.value)}>
                  <option value="">Livre (sem dono)</option>
                  {activeMembers.map((m) => <option key={m.id} value={m.id}>{m.name} — {AREA_LABELS[m.area]}</option>)}
                </select>
              </Field>
              <Field label="Entregue em"><input type="date" className="field-input" value={form.deliveredAt} onChange={(e) => set("deliveredAt", e.target.value)} /></Field>
              <Field label="Acessórios" className="col-span-1 sm:col-span-3"><input className="field-input" value={form.accessories} onChange={(e) => set("accessories", e.target.value)} placeholder="Carregador, capa..." /></Field>
            </div>

            <div className="grid grid-cols-1 gap-3 border-t border-neutral-100 pt-4 sm:grid-cols-2 dark:border-neutral-800">
              <Field label="Observações" className="sm:col-span-2"><input className="field-input" value={form.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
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
