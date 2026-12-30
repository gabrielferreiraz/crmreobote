"use client";

import { AREA_LABELS, AREA_OPTIONS, type AreaValue } from "@/lib/areas";
import { PHONE_MODELS, canonicalModel } from "@/lib/phone-devices/models";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Plus, Loader2, KeyRound, Camera, UserX, UserCheck, Trash2, Pencil, History, Search, Filter, X, GraduationCap, Eye } from "lucide-react";
import { Avatar } from "@/components/avatar";
import { Badge } from "@/components/badge";
import { Modal } from "@/components/modal";
import { AvailableDevicePicker, fetchAvailablePhones, type PickedDevice } from "./available-device-picker";
import type { DeviceRow } from "@/lib/phone-devices/types";
import { SignedTermDialog } from "@/components/terms/signed-term-dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DeactivateMemberDialog } from "./deactivate-member-dialog";
import { MemberDrawer } from "./member-drawer";
import { PhoneInput } from "@/components/phone-input";
import { PasswordInput } from "@/components/password-input";
import { LoadingDots } from "@/components/loading-dots";
import { Select } from "@/components/select";
import { Switch } from "@/components/switch";
import { requestJson } from "@/lib/client-request";
import { useVisiblePoll } from "@/lib/use-visible-poll";
import { AcademyOnboardingPreview } from "@/components/academy/academy-onboarding-preview";

/** Gmail e celular da pessoa, carregados quando a edição abre (ficam em tabelas próprias). */
type EditExtras = {
  loaded: boolean;
  credId: string | null;
  hadPassword: boolean;
  gmail: string;
  gmailPw: string;
  deviceId: string | null;
  imeiField: "imei1" | "imei2";
  model: string;
  imei: string;
  line: string;
  orig: { gmail: string; model: string; imei: string; line: string };
};

const EMPTY_EXTRAS: EditExtras = {
  loaded: false, credId: null, hadPassword: false, gmail: "", gmailPw: "", deviceId: null, imeiField: "imei1",
  model: "", imei: "", line: "", orig: { gmail: "", model: "", imei: "", line: "" },
};

type Member = {
  id: string;
  role: "OWNER" | "MANAGER" | "SUPERVISOR" | "MEMBER";
  active: boolean;
  canManageProcesses: boolean;
  /** Liga/desliga acesso de supervisor só no Painel Nichos (app separado), sem mudar nada aqui — ver schema.prisma. */
  panelNichosSupervisorAccess: boolean;
  area: AreaValue;
  /** "Conta na meta" — se as vendas ganhas desta pessoa entram na meta mensal
   * e nos números da TV (ver comentário completo em prisma/schema.prisma,
   * campo OrganizationUser.countsTowardGoal). */
  countsTowardGoal: boolean;
  /** Aparece no pódio (top 3) da TV principal / no Ranking do mês completo da
   * TV interna — ver OrganizationUser.showInPodium/showInMonthRanking. */
  showInPodium: boolean;
  showInMonthRanking: boolean;
  user: {
    id: string;
    name: string;
    email: string;
    birthDate: Date | string | null;
    acceptedTerm?: boolean;
    acceptedTermAt?: Date | string | null;
  };
  team: { id: string; name: string } | null;
  photoUrl: string | null;
  lastActiveAt: Date | string | null;
  whatsappConnected: boolean;
  whatsappPhone: string | null;
  academyOnboardingStatus: "NOT_REQUIRED" | "REQUIRED" | "STARTED" | "CRM_UNLOCKED";
};

/** "2026-07-12" → "12/07" (dia/mês, sem ano — pra mostrar sob o e-mail na tabela, ver aniversário). */
function formatBirthDateShort(value: Member["user"]["birthDate"]): string | null {
  if (!value) return null;
  const d = new Date(value);
  return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** "2026-07-12T00:00:00.000Z" → "2026-07-12", o formato que <input type="date"> espera. */
function toDateInputValue(value: Member["user"]["birthDate"]): string {
  if (!value) return "";
  return new Date(value).toISOString().slice(0, 10);
}

const ROLE_LABELS: Record<Member["role"], string> = {
  OWNER: "Dono",
  MANAGER: "Gerente",
  SUPERVISOR: "Supervisor",
  MEMBER: "Membro",
};

// Mesma lista de colunas no cabeçalho e em cada linha — é o que garante que
// select, badge, checkbox ou nada (célula vazia) sempre caem exatamente sob
// a coluna certa, em vez de empurrar o resto da linha quando um campo não
// se aplica (ex.: Dono não tem Papel/Área pra escolher).
// A última coluna (ações) precisa caber os 5 botões INTEIROS — antes tinha 140px pra
// um botão "Editar" com texto + 4 ícones (~260px), o conteúdo estourava pra
// esquerda e cobria a coluna vizinha. Hoje o "Editar" é só ícone no desktop
// (ver a linha abaixo) e a coluna tem 160px.
const GRID_COLS = "lg:grid-cols-[minmax(0,1fr)_110px_90px_110px_130px_90px_130px_150px_160px]";
/** Sem a coluna "Meta e ranking" (só o Dono a vê) — mantém "Painel Nichos", que é de todos. */
const GRID_COLS_NO_RANKING = "lg:grid-cols-[minmax(0,1fr)_110px_90px_110px_130px_90px_130px_160px]";

// Espelha ONLINE_THRESHOLD_MS de lib/user-activity.ts — não importa direto
// de lá porque esse módulo puxa o client do Prisma, que não pode entrar no
// bundle do navegador.
const ONLINE_THRESHOLD_MS = 2 * 60_000;

type MemberFilters = {
  role: Member["role"] | "ALL";
  teamId: string;
  whatsapp: "ALL" | "CONNECTED" | "DISCONNECTED";
  area: Member["area"] | "ALL";
  processes: "ALL" | "YES" | "NO";
  ranking: "ALL" | "ACTIVE" | "INACTIVE";
};

const EMPTY_FILTERS: MemberFilters = {
  role: "ALL",
  teamId: "ALL",
  whatsapp: "ALL",
  area: "ALL",
  processes: "ALL",
  ranking: "ALL",
};

function isOnline(lastActiveAt: Member["lastActiveAt"]) {
  if (!lastActiveAt) return false;
  return Date.now() - new Date(lastActiveAt).getTime() < ONLINE_THRESHOLD_MS;
}

function hasAcademyRequirement(member: Member): boolean {
  return member.academyOnboardingStatus === "REQUIRED" || member.academyOnboardingStatus === "STARTED";
}

/** "17/07/2026 14:32" — data/hora cheia do último heartbeat, pra "Acessado pela última vez em". */
function lastSeenFull(lastActiveAt: Member["lastActiveAt"]) {
  if (!lastActiveAt) return null;
  return new Date(lastActiveAt).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const CORPORATE_DOMAIN = "reoboteconsorcios.com.br";

/** "Caiki Lenis" → "caiki.lenis@reoboteconsorcios.com.br" (primeiro e último nome, sem acento). */
function suggestCorporateEmail(fullName: string): string {
  const parts = fullName
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, "")
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "";
  const local = parts.length === 1 ? parts[0] : `${parts[0]}.${parts[parts.length - 1]}`;
  return `${local}@${CORPORATE_DOMAIN}`;
}

export function MembersTable({
  initialMembers,
  currentUserId,
  isOwner,
  canToggleActive = false,
  previewName,
  defaultPassword = "",
  defaultCrmPassword = "",
}: {
  initialMembers: Member[];
  currentUserId: string;
  isOwner: boolean;
  /** RH: pode ativar/inativar (menos Donos e a si mesmo), sem os demais poderes do Dono. */
  canToggleActive?: boolean;
  previewName: string;
  /** Senha que já vem preenchida no cadastro (CRM e Gmail); dá para trocar antes de salvar. */
  defaultPassword?: string;
  /** Senha do CRM pré-preenchida no cadastro (a do Gmail usa defaultPassword). */
  defaultCrmPassword?: string;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"active" | "inactive">("active");
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<MemberFilters>(EMPTY_FILTERS);
  const [openFilter, setOpenFilter] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [academyPreviewOpen, setAcademyPreviewOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [gmail, setGmail] = useState("");
  const [gmailPassword, setGmailPassword] = useState(defaultPassword);
  const [phoneModel, setPhoneModel] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [imei, setImei] = useState("");
  // Aparelho já cadastrado e disponível, escolhido no campo de modelo.
  const [pickedDevices, setPickedDevices] = useState<PickedDevice[]>([]);
  const [availablePhones, setAvailablePhones] = useState<DeviceRow[]>([]);
  const [phonesLoaded, setPhonesLoaded] = useState(false);
  const loadingPhones = open && !phonesLoaded;
  useEffect(() => {
    if (!open) return;
    let alive = true;
    fetchAvailablePhones()
      .then((l) => alive && setAvailablePhones(l))
      .catch(() => {})
      .finally(() => alive && setPhonesLoaded(true));
    return () => {
      alive = false;
    };
  }, [open]);
  const [role, setRole] = useState<Member["role"]>("MEMBER");
  const [area, setNewMemberArea] = useState<Member["area"]>("VENDAS");
  const [newMemberAcademyRequired, setNewMemberAcademyRequired] = useState(true);
  // Só o Dono cria usuário, e SEMPRE digitando a senha aqui — nunca mais
  // gerada pelo sistema (ver POST /api/org/members). O botão "Adicionar
  // usuário" abaixo já é isOwner-only, então este campo só existe pra quem
  // pode preenchê-lo.
  const [createPassword, setCreatePassword] = useState(defaultCrmPassword);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [memberToRemove, setMemberToRemove] = useState<Member | null>(null);
  const [memberToDeactivate, setMemberToDeactivate] = useState<Member | null>(null);
  // Depois de desativar alguém de Vendas, oferece o atalho pra "Passar
  // carteira de clientes" (Equipes) — pedido explícito: senão a carteira
  // some de vista (ninguém lembra de ir transferir depois).
  const [deactivatedVendas, setDeactivatedVendas] = useState<Member | null>(null);
  const [memberToReset, setMemberToReset] = useState<Member | null>(null);
  const [usuarioSelecionado, setUsuarioSelecionado] = useState<Member | null>(null);
  const [drawerAberto, setDrawerAberto] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [resetLoading, setResetLoading] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetSuccessName, setResetSuccessName] = useState<string | null>(null);
  const [memberToRename, setMemberToRename] = useState<Member | null>(null);
  // "Meta e ranking" — as 3 opções (conta na meta, pódio, ranking do mês)
  // ficam numa janela só em vez de 3 colunas na tabela (pedido explícito: a
  // página já estava cheia de perguntas).
  const [memberGoalRanking, setMemberGoalRanking] = useState<Member | null>(null);
  const [newName, setNewName] = useState("");
  const [newEmail, setNewEmail] = useState("");
  // "de nascimento" — mesmo diálogo de editar nome, ver renameMember abaixo
  // (nome "rename" ficou curto pro que o diálogo faz agora, mas não vale o
  // risco de renomear função/estado usados em vários lugares só por isso).
  const [newBirthDate, setNewBirthDate] = useState("");
  const [academyRequired, setAcademyRequired] = useState(false);
  const [confirmAcademyRequirement, setConfirmAcademyRequirement] = useState(false);
  const [extras, setExtras] = useState<EditExtras>(EMPTY_EXTRAS);
  const [renameLoading, setRenameLoading] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadTargetId = useRef<string | null>(null);
  const [presence, setPresence] = useState<Record<string, string | null>>({});
  const presenceRequestRef = useRef<AbortController | null>(null);
  // userId → data da assinatura do termo (null = não assinou), atualizado por fetch.
  const [termViewUserId, setTermViewUserId] = useState<string | null>(null);
  const [termSigned, setTermSigned] = useState<Record<string, { accepted: boolean; at: string | null }>>({});

  // Atualiza os pontinhos de "online" sozinho, sem re-render da página
  // inteira (router.refresh() re-buscaria tudo do servidor à toa).
  useVisiblePoll(async () => {
    presenceRequestRef.current?.abort();
    const controller = new AbortController();
    presenceRequestRef.current = controller;
    try {
      const res = await fetch("/api/presence/status", { signal: controller.signal });
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (!data?.members) return;
      const next: Record<string, string | null> = {};
      for (const m of data.members as { userId: string; lastActiveAt: string | null }[]) {
        next[m.userId] = m.lastActiveAt;
      }
      setPresence(next);
    } catch {
      // Abort ao sair da tela, ou rede oscilando: os pontinhos ficam como
      // estão e o próximo ciclo corrige.
    }
  }, 20_000);

  // Termo de responsabilidade: quando alguém assina, aparece "Termo assinado"
  // aqui sem recarregar a página.
  useVisiblePoll(async () => {
    try {
      const res = await fetch("/api/terms/equipment/status");
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      if (!data?.users) return;
      const next: Record<string, { accepted: boolean; at: string | null }> = {};
      for (const u of data.users as { userId: string; acceptedTerm: boolean; acceptedTermAt: string | null }[]) {
        next[u.userId] = { accepted: u.acceptedTerm, at: u.acceptedTermAt };
      }
      setTermSigned(next);
    } catch {
      // rede oscilando: o próximo ciclo corrige
    }
  }, 20_000);

  useEffect(() => () => {
    presenceRequestRef.current?.abort();
  }, []);

  const activeMembers = useMemo(() => initialMembers.filter((m) => m.active), [initialMembers]);
  const inactiveMembers = useMemo(() => initialMembers.filter((m) => !m.active), [initialMembers]);
  const visibleMembers = tab === "active" ? activeMembers : inactiveMembers;
  const teamOptions = useMemo(
    () => Array.from(new Map(initialMembers.filter((m) => m.team).map((m) => [m.team!.id, m.team!.name])).entries()).sort((a, b) => a[1].localeCompare(b[1], "pt-BR")),
    [initialMembers],
  );
  const filteredMembers = useMemo(() => {
    const normalizedSearch = search.trim().toLocaleLowerCase("pt-BR");
    return visibleMembers.filter((m) => {
      const searchable = [m.user.name, m.user.email, m.team?.name ?? "", ROLE_LABELS[m.role], m.area].join(" ").toLocaleLowerCase("pt-BR");
      const hasRanking = m.countsTowardGoal || m.showInPodium || m.showInMonthRanking;
      return (
        (!normalizedSearch || searchable.includes(normalizedSearch)) &&
        (filters.role === "ALL" || m.role === filters.role) &&
        (filters.teamId === "ALL" || m.team?.id === filters.teamId) &&
        (filters.whatsapp === "ALL" || (filters.whatsapp === "CONNECTED" ? m.whatsappConnected : !m.whatsappConnected)) &&
        (filters.area === "ALL" || m.area === filters.area) &&
        (filters.processes === "ALL" || (filters.processes === "YES" ? m.canManageProcesses || m.role === "OWNER" || m.area === "ADMINISTRATIVO" || m.area === "POS_CONTEMPLACAO" : !m.canManageProcesses && m.role !== "OWNER" && m.area !== "ADMINISTRATIVO" && m.area !== "POS_CONTEMPLACAO")) &&
        (filters.ranking === "ALL" || (filters.ranking === "ACTIVE" ? hasRanking : !hasRanking))
      );
    });
  }, [filters, search, visibleMembers]);
  const activeFilterCount = Object.values(filters).filter((value) => value !== "ALL").length;

  function updateFilter<K extends keyof MemberFilters>(key: K, value: MemberFilters[K]) {
    setFilters((current) => ({ ...current, [key]: value }));
  }

  function clearFilters() {
    setSearch("");
    setFilters(EMPTY_FILTERS);
    setOpenFilter(null);
  }

  // Aparelhos e credenciais são só do Dono e do RH (as APIs conferem de novo).
  const canSeeDetails = isOwner || canToggleActive;

  function abrirEdicao(m: Member) {
    setRenameError(null);
    setMemberToRename(m);
    setNewName(m.user.name);
    setNewEmail(m.user.email);
    setNewBirthDate(toDateInputValue(m.user.birthDate));
    setAcademyRequired(hasAcademyRequirement(m));
    setExtras(EMPTY_EXTRAS);
    void carregarExtras(m);
  }

  async function carregarExtras(m: Member) {
    const [devs, creds] = await Promise.all([
      requestJson("/api/phone-devices", undefined, { silent: true }),
      requestJson(`/api/member-credentials?memberId=${encodeURIComponent(m.id)}`, undefined, { silent: true }),
    ]);
    if (!devs.ok || !creds.ok) {
      setRenameError("Não foi possível carregar o Gmail e o celular desta pessoa. Os demais campos podem ser salvos normalmente.");
      return;
    }
    const device = (devs.data.devices as { id: string; type: string; model: string; imei1: string | null; imei2: string | null; line1: string | null; holderMemberId: string | null }[])
      .find((d) => d.type === "CELULAR" && d.holderMemberId === m.id);
    const cred = (creds.data.credentials as { id: string; system: string; username: string; hasPassword: boolean }[]).find((c) => c.system === "Gmail");
    const imeiField = device?.imei2 && !device.imei1 ? "imei2" : "imei1";
    const next = {
      gmail: cred?.username ?? "",
      model: device?.model ?? "",
      imei: (device && (device.imei1 ?? device.imei2)) ?? "",
      line: device?.line1 ?? "",
    };
    // Só aplica se ainda for a mesma pessoa aberta.
    setExtras({
      loaded: true, credId: cred?.id ?? null, hadPassword: cred?.hasPassword ?? false, gmail: next.gmail, gmailPw: "",
      deviceId: device?.id ?? null, imeiField, model: next.model, imei: next.imei, line: next.line, orig: next,
    });
  }

  /** Grava Gmail e celular (só o que mudou). Devolve a mensagem de erro, ou null se deu certo. */
  async function salvarExtras(m: Member): Promise<string | null> {
    if (!extras.loaded) return null;
    const gmail = extras.gmail.trim();
    const model = canonicalModel(extras.model);
    const imei = extras.imei.replace(/\s|-/g, "");
    const line = extras.line.trim();
    const o = extras.orig;

    if (imei && !/^\d{14,17}$/.test(imei)) return "IMEI inválido: use de 14 a 17 números.";
    if ((imei !== o.imei || line !== o.line) && !model) return "Informe o modelo do celular.";

    if (gmail !== o.gmail || extras.gmailPw) {
      if (!gmail) {
        if (extras.credId) return "Para tirar o Gmail, apague a conta em Credenciais.";
      } else if (extras.credId) {
        const r = await requestJson(`/api/member-credentials/${extras.credId}`, {
          method: "PATCH",
          json: { username: gmail, ...(extras.gmailPw ? { password: extras.gmailPw } : {}) },
        }, { silent: true });
        if (!r.ok) return r.error;
      } else {
        const r = await requestJson("/api/member-credentials", {
          method: "POST",
          json: { memberId: m.id, system: "Gmail", username: gmail, ...(extras.gmailPw ? { password: extras.gmailPw } : {}) },
        }, { silent: true });
        if (!r.ok) return r.error;
        setExtras((x) => ({ ...x, credId: r.data.credential.id }));
      }
      setExtras((x) => ({ ...x, gmailPw: "", hadPassword: x.hadPassword || Boolean(extras.gmailPw), orig: { ...x.orig, gmail } }));
    }

    if (model && (model !== o.model || imei !== o.imei || line !== o.line)) {
      if (extras.deviceId) {
        const r = await requestJson(`/api/phone-devices/${extras.deviceId}`, {
          method: "PATCH",
          json: {
            model,
            ...(imei !== o.imei ? { [extras.imeiField]: imei || null } : {}),
            ...(line !== o.line ? { line1: line || null } : {}),
          },
        }, { silent: true });
        if (!r.ok) return r.error;
      } else {
        const staff = m.area === "ADMINISTRATIVO";
        const r = await requestJson("/api/phone-devices", {
          method: "POST",
          json: {
            type: "CELULAR", model, status: "EM_USO", holderMemberId: m.id,
            holderKind: staff ? "FUNCIONARIO" : "COLABORADOR",
            ...(staff ? { context: "Administrativo" } : {}),
            ...(imei ? { imei1: imei } : {}), ...(line ? { line1: line } : {}),
          },
        }, { silent: true });
        if (!r.ok) return r.error;
        setExtras((x) => ({ ...x, deviceId: r.data.device.id }));
      }
      setExtras((x) => ({ ...x, model, orig: { ...x.orig, model, imei, line } }));
    }
    return null;
  }

  function abrirDrawer(member: Member) {
    setUsuarioSelecionado(member);
    setDrawerAberto(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const res = await fetch("/api/org/members", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        email,
        role,
        area,
        password: createPassword,
        gmail: gmail.trim() || undefined,
        gmailPassword: gmail.trim() && gmailPassword ? gmailPassword : undefined,
        deviceIds: pickedDevices.length > 0 ? pickedDevices.map((d) => d.id) : undefined,
        phoneModel: pickedDevices.length > 0 ? undefined : phoneModel.trim() || undefined,
        phoneNumber: pickedDevices.length > 0 ? undefined : phoneNumber.trim() || undefined,
        imei: pickedDevices.length > 0 ? undefined : imei.trim() || undefined,
        academyRequired: role === "MEMBER" && area === "VENDAS" ? newMemberAcademyRequired : undefined,
      }),
    });

    const data = await res.json().catch(() => ({}));
    setLoading(false);

    if (!res.ok) {
      setError(data.error ?? "Erro ao adicionar usuário");
      return;
    }

    setOpen(false);
    setName("");
    setEmail("");
    setGmail("");
    setGmailPassword(defaultPassword);
    setPhoneModel("");
    setPhoneNumber("");
    setImei("");
    setPickedDevices([]);
    setRole("MEMBER");
    setNewMemberArea("VENDAS");
    setNewMemberAcademyRequired(true);
    setCreatePassword(defaultCrmPassword);
    if (data.warning) window.alert(data.warning);
    router.refresh();
  }

  async function changeRole(userId: string, newRole: Member["role"]) {
    const res = await fetch(`/api/org/members/${userId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: newRole }),
    });
    if (res.ok) router.refresh();
  }

  async function removeMember(userId: string) {
    const res = await fetch(`/api/org/members/${userId}`, { method: "DELETE" });
    if (res.ok) router.refresh();
  }

  async function setActive(userId: string, active: boolean) {
    const res = await fetch(`/api/org/members/${userId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active }),
    });
    if (res.ok) router.refresh();
    else window.alert((await res.json().catch(() => null))?.error ?? "Não foi possível alterar o usuário");
    return res.ok;
  }

  async function setCanManageProcesses(userId: string, canManageProcesses: boolean) {
    const res = await fetch(`/api/org/members/${userId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ canManageProcesses }),
    });
    if (res.ok) router.refresh();
  }

  async function setPanelNichosSupervisorAccess(userId: string, panelNichosSupervisorAccess: boolean) {
    const res = await fetch(`/api/org/members/${userId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ panelNichosSupervisorAccess }),
    });
    if (res.ok) router.refresh();
  }

  async function setArea(userId: string, area: Member["area"]) {
    const res = await fetch(`/api/org/members/${userId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ area }),
    });
    if (res.ok) router.refresh();
  }

  async function setGoalRankingFlag(
    member: Member,
    field: "countsTowardGoal" | "showInPodium" | "showInMonthRanking",
    value: boolean,
  ) {
    // Otimista: a janela reflete na hora; o refresh traz o valor real.
    setMemberGoalRanking({ ...member, [field]: value });
    const res = await fetch(`/api/org/members/${member.user.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [field]: value }),
    });
    if (!res.ok) setMemberGoalRanking(member);
    router.refresh();
  }

  function triggerPhotoUpload(userId: string) {
    uploadTargetId.current = userId;
    fileInputRef.current?.click();
  }

  async function handlePhotoSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    const userId = uploadTargetId.current;
    e.target.value = "";
    if (!file || !userId) return;

    setUploadingId(userId);
    setAvatarError(null);
    const formData = new FormData();
    formData.append("file", file);

    const res = await fetch(`/api/org/members/${userId}/avatar`, { method: "POST", body: formData });
    setUploadingId(null);

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setAvatarError(data.error ?? "Erro ao enviar foto");
      return;
    }

    router.refresh();
  }

  async function resetMemberPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!memberToReset) return;
    setResetLoading(true);
    setResetError(null);

    const res = await fetch(`/api/org/members/${memberToReset.user.id}/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: newPassword }),
    });
    const data = await res.json().catch(() => ({}));
    setResetLoading(false);

    if (!res.ok) {
      setResetError(data.error ?? "Erro ao trocar senha");
      return;
    }

    setResetSuccessName(memberToReset.user.name);
    setMemberToReset(null);
    setNewPassword("");
  }

  async function saveMemberProfile() {
    if (!memberToRename) return false;
    setRenameLoading(true);
    setRenameError(null);

    const wasAcademyRequired = hasAcademyRequirement(memberToRename);
    const academyOnboardingAction = academyRequired === wasAcademyRequired
      ? undefined
      : academyRequired
        ? "REQUIRE"
        : "EXEMPT";
    const res = await requestJson(`/api/org/members/${memberToRename.user.id}`, {
      method: "PATCH",
      json: isOwner
        ? { name: newName, email: newEmail, birthDate: newBirthDate || null, academyOnboardingAction }
        : { name: newName, birthDate: newBirthDate || null },
    }, { silent: true });
    setRenameLoading(false);

    if (!res.ok) {
      setRenameError(res.error);
      return false;
    }

    setRenameLoading(true);
    const extraError = await salvarExtras(memberToRename);
    setRenameLoading(false);
    router.refresh();
    if (extraError) {
      setConfirmAcademyRequirement(false);
      setRenameError(`Dados da pessoa salvos, mas: ${extraError}`);
      return false;
    }

    setConfirmAcademyRequirement(false);
    setMemberToRename(null);
    setNewName("");
    setNewEmail("");
    setNewBirthDate("");
    return true;
  }

  async function renameMember(e: React.FormEvent) {
    e.preventDefault();
    if (!memberToRename) return;

    if (academyRequired && !hasAcademyRequirement(memberToRename)) {
      setConfirmAcademyRequirement(true);
      return;
    }

    await saveMemberProfile();
  }

  return (
    <div className="space-y-4">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={handlePhotoSelected}
      />

      {academyPreviewOpen && (
        <AcademyOnboardingPreview name={previewName} onClose={() => setAcademyPreviewOpen(false)} />
      )}

      {avatarError && (
        <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-500/10 dark:text-red-300">
          {avatarError}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-md border border-neutral-200 dark:border-neutral-800 bg-neutral-100 dark:bg-neutral-800 p-0.5">
          <button
            onClick={() => setTab("active")}
            className={`rounded px-3 py-1.5 text-xs font-medium transition-colors ${
              tab === "active"
                ? "bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 shadow-sm"
                : "text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200"
            }`}
          >
            Ativos ({activeMembers.length})
          </button>
          <button
            onClick={() => setTab("inactive")}
            className={`rounded px-3 py-1.5 text-xs font-medium transition-colors ${
              tab === "inactive"
                ? "bg-white dark:bg-neutral-900 text-neutral-900 dark:text-neutral-100 shadow-sm"
                : "text-neutral-500 dark:text-neutral-400 hover:text-neutral-800 dark:hover:text-neutral-200"
            }`}
          >
            Inativos ({inactiveMembers.length})
          </button>
        </div>
        {/* Só o Dono cria usuário — é quem também define a senha na hora
            (ver formulário abaixo), então Gerente nunca chega a abrir este
            diálogo. Reforçado também no servidor (POST /api/org/members é
            OWNER-only), esta checagem aqui é só pra não oferecer um botão
            que ia devolver 403. */}
        {isOwner && (
          <div className="flex flex-wrap items-center gap-2">
            {isOwner && (
              <button type="button" onClick={() => setAcademyPreviewOpen(true)} className="btn-secondary">
                <Eye className="h-4 w-4" strokeWidth={2} />
                Ver primeiro acesso
              </button>
            )}
            <button onClick={() => setOpen(true)} className="btn-primary">
              <Plus className="h-4 w-4" strokeWidth={2.5} />
              Adicionar usuário
            </button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[240px] flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400" strokeWidth={2} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar usuário..."
            aria-label="Buscar usuário"
            className="field-input w-full pl-9"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-neutral-400 hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
              title="Limpar busca"
              aria-label="Limpar busca"
            >
              <X className="h-3.5 w-3.5" strokeWidth={2} />
            </button>
          )}
        </label>
        <span className="text-xs text-neutral-500 dark:text-neutral-400">
          {filteredMembers.length} de {visibleMembers.length}
        </span>
        {(search || activeFilterCount > 0) && (
          <button
            type="button"
            onClick={clearFilters}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-800 dark:hover:bg-neutral-800 dark:hover:text-neutral-200"
          >
            <X className="h-3.5 w-3.5" strokeWidth={2} />
            Limpar filtros
          </button>
        )}
      </div>

      {filteredMembers.length === 0 ? (
        <div className="card px-4 py-6 text-center text-sm text-neutral-400 dark:text-neutral-500">
          {visibleMembers.length === 0
            ? tab === "active"
              ? "Nenhum usuário ativo."
              : "Nenhum usuário inativo."
            : "Nenhum usuário encontrado com esses filtros."}
        </div>
      ) : (
        <div className="card divide-y divide-neutral-100 overflow-hidden dark:divide-neutral-800">
          <div className={`hidden gap-4 px-4 py-2.5 text-xs font-medium tracking-wide text-neutral-400 uppercase dark:text-neutral-500 lg:grid lg:items-center ${isOwner ? GRID_COLS : GRID_COLS_NO_RANKING}`}>
            <span>Usuário</span>
            <FilterHeader label="Papel" filterKey="role" active={filters.role !== "ALL"} openFilter={openFilter} onToggle={setOpenFilter}>
              <FilterOption label="Todos" selected={filters.role === "ALL"} onClick={() => updateFilter("role", "ALL")} />
              {Object.entries(ROLE_LABELS).map(([value, label]) => (
                <FilterOption key={value} label={label} selected={filters.role === value} onClick={() => updateFilter("role", value as Member["role"])} />
              ))}
            </FilterHeader>
            <FilterHeader label="Equipe" filterKey="team" active={filters.teamId !== "ALL"} openFilter={openFilter} onToggle={setOpenFilter}>
              <FilterOption label="Todas" selected={filters.teamId === "ALL"} onClick={() => updateFilter("teamId", "ALL")} />
              {teamOptions.map(([value, label]) => (
                <FilterOption key={value} label={label} selected={filters.teamId === value} onClick={() => updateFilter("teamId", value)} />
              ))}
            </FilterHeader>
            <FilterHeader label="WhatsApp" filterKey="whatsapp" active={filters.whatsapp !== "ALL"} openFilter={openFilter} onToggle={setOpenFilter}>
              <FilterOption label="Todos" selected={filters.whatsapp === "ALL"} onClick={() => updateFilter("whatsapp", "ALL")} />
              <FilterOption label="Conectados" selected={filters.whatsapp === "CONNECTED"} onClick={() => updateFilter("whatsapp", "CONNECTED")} />
              <FilterOption label="Desconectados" selected={filters.whatsapp === "DISCONNECTED"} onClick={() => updateFilter("whatsapp", "DISCONNECTED")} />
            </FilterHeader>
            <FilterHeader label="Área" filterKey="area" active={filters.area !== "ALL"} openFilter={openFilter} onToggle={setOpenFilter}>
              <FilterOption label="Todas" selected={filters.area === "ALL"} onClick={() => updateFilter("area", "ALL")} />
              <FilterOption label="Vendas" selected={filters.area === "VENDAS"} onClick={() => updateFilter("area", "VENDAS")} />
              <FilterOption label="Administrativo" selected={filters.area === "ADMINISTRATIVO"} onClick={() => updateFilter("area", "ADMINISTRATIVO")} />
              <FilterOption label="Financeiro" selected={filters.area === "FINANCEIRO"} onClick={() => updateFilter("area", "FINANCEIRO")} />
              <FilterOption label="Pós-contemplação" selected={filters.area === "POS_CONTEMPLACAO"} onClick={() => updateFilter("area", "POS_CONTEMPLACAO")} />
              <FilterOption label="Recursos Humanos" selected={filters.area === "RECURSOS_HUMANOS"} onClick={() => updateFilter("area", "RECURSOS_HUMANOS")} />
            </FilterHeader>
            <FilterHeader label="Processos" filterKey="processes" active={filters.processes !== "ALL"} openFilter={openFilter} onToggle={setOpenFilter}>
              <FilterOption label="Todos" selected={filters.processes === "ALL"} onClick={() => updateFilter("processes", "ALL")} />
              <FilterOption label="Com acesso" selected={filters.processes === "YES"} onClick={() => updateFilter("processes", "YES")} />
              <FilterOption label="Sem acesso" selected={filters.processes === "NO"} onClick={() => updateFilter("processes", "NO")} />
            </FilterHeader>
            <span title="Treinamento para supervisor: libera leads da própria equipe no Painel Nichos, sem mudar nada aqui no CRM">Painel Nichos</span>
            {isOwner && <FilterHeader label="Meta e ranking" filterKey="ranking" active={filters.ranking !== "ALL"} openFilter={openFilter} onToggle={setOpenFilter}>
              <FilterOption label="Todos" selected={filters.ranking === "ALL"} onClick={() => updateFilter("ranking", "ALL")} />
              <FilterOption label="Alguma opção ativa" selected={filters.ranking === "ACTIVE"} onClick={() => updateFilter("ranking", "ACTIVE")} />
              <FilterOption label="Tudo desativado" selected={filters.ranking === "INACTIVE"} onClick={() => updateFilter("ranking", "INACTIVE")} />
            </FilterHeader>}
            <span />
          </div>
          {filteredMembers.map((m) => {
            const effectiveLastActiveAt = m.user.id in presence ? presence[m.user.id] : m.lastActiveAt;
            const online = isOnline(effectiveLastActiveAt);
            const seenFull = lastSeenFull(effectiveLastActiveAt);
            const hasImplicitProcessAccess = m.role === "OWNER" || m.area === "ADMINISTRATIVO" || m.area === "POS_CONTEMPLACAO";

            return (
            <div
              key={m.id}
              onClick={(e) => {
                // Clique na linha abre o painel; botões, selects e links continuam fazendo só o que já faziam.
                const target = e.target as HTMLElement;
                if (!canSeeDetails || !e.currentTarget.contains(target) || target.closest("button, a, input, label")) return;
                abrirDrawer(m);
              }}
              className={`${canSeeDetails ? "cursor-pointer " : ""}grid grid-cols-1 gap-3 p-4 transition-colors lg:items-center lg:gap-4 hover:bg-neutral-50 dark:hover:bg-neutral-900/50 ${isOwner ? GRID_COLS : GRID_COLS_NO_RANKING} ${!m.active ? "opacity-60" : ""}`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                {isOwner ? (
                  <button
                    onClick={() => triggerPhotoUpload(m.user.id)}
                    className="group relative shrink-0"
                    title="Alterar foto"
                    disabled={uploadingId === m.user.id}
                  >
                    <Avatar name={m.user.name} src={m.photoUrl} size="sm" />
                    <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/50 opacity-0 transition-opacity group-hover:opacity-100 coarse:opacity-100">
                      {uploadingId === m.user.id ? (
                        <Loader2 className="h-3 w-3 animate-spin text-white" strokeWidth={2} />
                      ) : (
                        <Camera className="h-3 w-3 text-white" strokeWidth={2} />
                      )}
                    </span>
                  </button>
                ) : (
                  <Avatar name={m.user.name} src={m.photoUrl} size="sm" />
                )}
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-medium text-neutral-900 dark:text-neutral-100">
                    {canSeeDetails ? (
                      <button type="button" onClick={() => abrirDrawer(m)} className="min-w-0 truncate text-left hover:underline">
                        {m.user.name}
                      </button>
                    ) : (
                      <span className="min-w-0 truncate">{m.user.name}</span>
                    )}
                    {!m.active && (
                      <Badge tone="neutral" className="shrink-0">
                        Inativo
                      </Badge>
                    )}
                    {/* Só um pontinho — a legenda "Online agora"/"Acessado pela última
                        vez..." logo abaixo já diz o mesmo com texto; repetir isso aqui
                        numa pílula cheia só disputava espaço com o nome à toa. */}
                    {m.active && (
                      <span
                        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                          online ? "bg-emerald-500" : "bg-neutral-300 dark:bg-neutral-600"
                        }`}
                        title={online ? "Online" : "Offline"}
                      />
                    )}
                  </p>
                  {/* Sem truncate de propósito — diferente do nome/status acima, o
                      e-mail é informação que às vezes precisa ser copiada/conferida
                      de verdade; break-all deixa quebrar linha em vez de esconder
                      atrás de reticências. */}
                  <p className="text-xs break-all text-neutral-500 dark:text-neutral-400">{m.user.email}</p>
                  {formatBirthDateShort(m.user.birthDate) && (
                    <p className="text-xs text-neutral-400 dark:text-neutral-500">🎂 {formatBirthDateShort(m.user.birthDate)}</p>
                  )}
                  {m.active && (
                    <p className="truncate text-xs text-neutral-400 dark:text-neutral-500">
                      {online
                        ? "Online agora"
                        : seenFull
                          ? `Acessado pela última vez em ${seenFull}`
                          : "Ainda não acessou"}
                    </p>
                  )}
                  {(() => {
                    const t = termSigned[m.user.id] ?? { accepted: !!m.user.acceptedTerm, at: m.user.acceptedTermAt ? String(m.user.acceptedTermAt) : null };
                    if (t.at) {
                      return (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setTermViewUserId(m.user.id);
                          }}
                          className="mt-1 block rounded-full focus-visible:outline focus-visible:outline-2"
                          title={`Assinado em ${new Date(t.at).toLocaleString("pt-BR")} — clique para abrir o termo`}
                        >
                          <Badge tone="success" size="sm" dot className="cursor-pointer hover:opacity-80">
                            Termo assinado
                          </Badge>
                        </button>
                      );
                    }
                    if (!t.accepted) {
                      return (
                        <Badge tone="warning" size="sm" className="mt-1" dot>
                          Termo pendente
                        </Badge>
                      );
                    }
                    return null;
                  })()}
                  {(m.academyOnboardingStatus === "REQUIRED" || m.academyOnboardingStatus === "STARTED") && (
                    <Badge tone="warning" size="sm" className="mt-1" dot>
                      Academy pendente
                    </Badge>
                  )}
                </div>
              </div>

              <div className="min-w-0">
                {isOwner && m.user.id !== currentUserId ? (
                  <Select
                    value={m.role}
                    onChange={(v) => changeRole(m.user.id, v as Member["role"])}
                    className="w-full py-1.5 text-xs"
                    options={[
                      { value: "OWNER", label: "Dono" },
                      { value: "MANAGER", label: "Gerente" },
                      { value: "SUPERVISOR", label: "Supervisor" },
                      { value: "MEMBER", label: "Membro" },
                    ]}
                  />
                ) : (
                  <Badge tone={m.role === "OWNER" ? "accent" : "neutral"}>{ROLE_LABELS[m.role]}</Badge>
                )}
              </div>

              <p className="truncate text-xs text-neutral-500 dark:text-neutral-400">{m.team?.name ?? "—"}</p>

              <div className="min-w-0">
                {/* Mesmo selo (cor/pontinho) que "Atividade por vendedor" em
                    relatorios/page.tsx já usa pro mesmo status — pensado pra
                    o Dono/Gerente bater o olho em quem está com o número
                    caído sem precisar abrir Relatórios. */}
                <span
                  title={m.whatsappConnected && m.whatsappPhone ? `Conectado — ${m.whatsappPhone}` : undefined}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${
                    m.whatsappConnected
                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-400"
                      : "bg-neutral-100 text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400"
                  }`}
                >
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${m.whatsappConnected ? "bg-emerald-500" : "bg-neutral-400"}`} />
                  {m.whatsappConnected ? "Conectado" : "Desconectado"}
                </span>
              </div>

              <div className="min-w-0">
                {m.role === "OWNER" ? (
                  <span className="text-xs text-neutral-400 dark:text-neutral-500">—</span>
                ) : isOwner ? (
                  <div
                    title="Área de atuação — Administrativo cadastra a cota; Financeiro cuida de parcelas e comissões; Pós-contemplação cuida dos processos; Recursos Humanos controla celulares e tablets. Quem não é de Vendas deixa de usar o CRM de vendas."
                  >
                    <Select
                      value={m.area}
                      onChange={(v) => setArea(m.user.id, v as Member["area"])}
                      className="w-full py-1.5 text-xs"
                      options={AREA_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
                    />
                  </div>
                ) : (
                  <Badge tone={m.area !== "VENDAS" ? "accent" : "neutral"}>
                    {AREA_LABELS[m.area]}
                  </Badge>
                )}
              </div>

              <div className="min-w-0">
                {hasImplicitProcessAccess ? (
                  <span title="Acesso total a Processos — automático pra Dono e área Administrativo">
                    <Badge tone="accent">Total</Badge>
                  </span>
                ) : isOwner ? (
                  <label
                    className="flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400"
                    title="Acesso administrativo ao Processos (pós-venda) mesmo sendo da área Vendas — edita etapas e move cards de todos os clientes ganhos"
                  >
                    <input
                      type="checkbox"
                      checked={m.canManageProcesses}
                      onChange={(e) => setCanManageProcesses(m.user.id, e.target.checked)}
                      className="h-3.5 w-3.5 shrink-0 rounded border-neutral-300 dark:border-neutral-700"
                    />
                    {m.canManageProcesses ? "Sim" : "Não"}
                  </label>
                ) : (
                  <span className="text-xs text-neutral-400 dark:text-neutral-500">{m.canManageProcesses ? "Sim" : "—"}</span>
                )}
              </div>

              <div className="min-w-0">
                {m.role !== "MEMBER" ? (
                  <span className="text-xs text-neutral-400 dark:text-neutral-500" title="Já tem acesso de supervisor no Painel Nichos pelo próprio papel">—</span>
                ) : isOwner ? (
                  <label
                    className="flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400"
                    title="Treinamento para supervisor: libera leads da própria equipe no Painel Nichos, sem mudar nada aqui no CRM"
                  >
                    <input
                      type="checkbox"
                      checked={m.panelNichosSupervisorAccess}
                      onChange={(e) => setPanelNichosSupervisorAccess(m.user.id, e.target.checked)}
                      className="h-3.5 w-3.5 shrink-0 rounded border-neutral-300 dark:border-neutral-700"
                    />
                    {m.panelNichosSupervisorAccess ? "Sim" : "Não"}
                  </label>
                ) : (
                  <span className="text-xs text-neutral-400 dark:text-neutral-500">{m.panelNichosSupervisorAccess ? "Sim" : "—"}</span>
                )}
              </div>

              {isOwner && (
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => setMemberGoalRanking(m)}
                    className="block w-full min-w-0 rounded-md p-0.5 text-left transition-colors hover:bg-neutral-100 dark:hover:bg-neutral-800"
                    title="Editar meta e ranking"
                  >
                    <GoalRankingSummary member={m} />
                  </button>
                </div>
              )}

              {isOwner ? (
                <div className="flex shrink-0 items-center gap-1 lg:justify-self-end">
                  <button
                    onClick={() => abrirEdicao(m)}
                    className="icon-btn-labeled lg:!px-1.5"
                    title="Editar usuário"
                    aria-label={`Editar usuário ${m.user.name}`}
                  >
                    <Pencil className="h-3.5 w-3.5" strokeWidth={2} />
                    <span className="lg:hidden">Editar</span>
                  </button>
                  <Link
                    href={`/configuracoes/usuarios/${m.user.id}/whatsapp-backup`}
                    className="icon-btn"
                    title="Backup de mensagens WhatsApp"
                    aria-label={`Ver backup de mensagens de WhatsApp de ${m.user.name}`}
                  >
                    <History className="h-3.5 w-3.5" strokeWidth={2} />
                  </Link>
                  {m.active ? (
                    <button
                      onClick={() => setMemberToReset(m)}
                      className="icon-btn"
                      title="Trocar senha"
                      aria-label={`Trocar senha de ${m.user.name}`}
                    >
                      <KeyRound className="h-3.5 w-3.5" strokeWidth={2} />
                    </button>
                  ) : (
                    <button
                      onClick={() => setActive(m.user.id, true)}
                      className="icon-btn hover:text-emerald-600 dark:hover:text-emerald-400"
                      title="Reativar"
                      aria-label={`Reativar ${m.user.name}`}
                    >
                      <UserCheck className="h-3.5 w-3.5" strokeWidth={2} />
                    </button>
                  )}
                  {m.user.id !== currentUserId && (
                    <>
                      {/* Separa "gerenciar perfil" (nome, backup, senha) das ações que
                          afetam o acesso da pessoa — um respiro visual antes do que
                          precisa de mais atenção antes de clicar. */}
                      <span className="mx-0.5 h-4 w-px shrink-0 bg-neutral-200 dark:bg-neutral-800" />
                      {m.active && (
                        <button
                          onClick={() => setMemberToDeactivate(m)}
                          className="icon-btn hover:text-amber-600 dark:hover:text-amber-400"
                          title="Desativar"
                          aria-label={`Desativar ${m.user.name}`}
                        >
                          <UserX className="h-3.5 w-3.5" strokeWidth={2} />
                        </button>
                      )}
                      <button
                        onClick={() => setMemberToRemove(m)}
                        className="icon-btn hover:text-red-600 dark:hover:text-red-400"
                        title="Remover"
                        aria-label={`Remover ${m.user.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={2} />
                      </button>
                    </>
                  )}
                </div>
              ) : canToggleActive && m.role !== "OWNER" && m.user.id !== currentUserId ? (
                <div className="flex shrink-0 items-center gap-1 lg:justify-self-end">
                  <button
                    type="button"
                    onClick={() => abrirEdicao(m)}
                    className="icon-btn"
                    title="Editar usuário"
                    aria-label={`Editar usuário ${m.user.name}`}
                  >
                    <Pencil className="h-3.5 w-3.5" strokeWidth={2} />
                  </button>
                  {m.active ? (
                    <button type="button" onClick={() => setMemberToDeactivate(m)} className="icon-btn-labeled hover:text-amber-600 dark:hover:text-amber-400" aria-label={`Desativar ${m.user.name}`}>
                      <UserX className="h-3.5 w-3.5" strokeWidth={2} /> Inativar
                    </button>
                  ) : (
                    <button type="button" onClick={() => setActive(m.user.id, true)} className="icon-btn-labeled hover:text-emerald-600 dark:hover:text-emerald-400" aria-label={`Reativar ${m.user.name}`}>
                      <UserCheck className="h-3.5 w-3.5" strokeWidth={2} /> Reativar
                    </button>
                  )}
                </div>
              ) : (
                <span className="hidden lg:block" />
              )}
            </div>
            );
          })}
        </div>
      )}

      {termViewUserId && <SignedTermDialog userId={termViewUserId} onClose={() => setTermViewUserId(null)} />}
      {memberGoalRanking && (
        <Modal onClose={() => setMemberGoalRanking(null)} maxWidth="max-w-md">
          <h2 className="text-lg font-semibold text-neutral-900 dark:text-neutral-100">Meta e ranking</h2>
          <p className="mb-4 text-sm text-neutral-500 dark:text-neutral-400">{memberGoalRanking.user.name}</p>
          <div className="space-y-3">
            <GoalRankingToggle
              label="Conta na meta"
              description="As vendas ganhas somam na meta mensal e nos totais da TV (vendas do mês/ano, Churrascômetro)."
              checked={memberGoalRanking.countsTowardGoal}
              onChange={(v) => setGoalRankingFlag(memberGoalRanking, "countsTowardGoal", v)}
            />
            <GoalRankingToggle
              label="Aparece no pódio da TV principal"
              description="Top 3 do mês na TV que fica à vista de cliente. Supervisor e Dono ficam fora por padrão."
              checked={memberGoalRanking.showInPodium}
              onChange={(v) => setGoalRankingFlag(memberGoalRanking, "showInPodium", v)}
            />
            <GoalRankingToggle
              label="Aparece no Ranking do mês"
              description="Lista completa de quem vendeu, na TV interna do ranking. Só o Dono fica fora por padrão."
              checked={memberGoalRanking.showInMonthRanking}
              onChange={(v) => setGoalRankingFlag(memberGoalRanking, "showInMonthRanking", v)}
            />
          </div>
          <p className="mt-4 text-xs text-neutral-400 dark:text-neutral-500">
            Mudar o papel da pessoa depois não altera essas opções sozinho.
          </p>
          <div className="mt-4 flex justify-end">
            <button onClick={() => setMemberGoalRanking(null)} className="btn-primary">
              Fechar
            </button>
          </div>
        </Modal>
      )}

      {open && (
        <Modal maxWidth="max-w-xl" onClose={() => {
          setOpen(false);
          setNewMemberAcademyRequired(true);
        }}>
          <h2 className="mb-4 text-lg font-semibold text-neutral-900 dark:text-neutral-100">Adicionar usuário</h2>
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="space-y-1">
              <label className="field-label">Nome (se ainda não existir)</label>
              <input
                autoFocus
                value={name}
                onChange={(e) => {
                  // Atualiza o e-mail enquanto ele estiver vazio ou ainda for a sugestão do nome anterior (ou seja, não foi editado à mão).
                  if (email === "" || email === suggestCorporateEmail(name)) setEmail(suggestCorporateEmail(e.target.value));
                  setName(e.target.value);
                }}
                className="field-input"
              />
            </div>
            <div className="space-y-1">
              <label className="field-label">E-mail <span className="font-normal text-neutral-400">(sugerido pelo nome)</span></label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="field-input"
              />
            </div>
            <div className="space-y-1">
              <label className="field-label">Senha (se ainda não existir)</label>
              <PasswordInput value={createPassword} onChange={setCreatePassword} minLength={8} />
              <p className="text-xs text-neutral-400 dark:text-neutral-500">
                Só o Dono define essa senha — a pessoa nunca cria a própria. Se o e-mail já for de um usuário
                existente (de outra organização), este campo é ignorado — a senha dele continua a mesma.
              </p>
            </div>
            <div className="space-y-1">
              <label className="field-label">Papel</label>
              <Select
                value={role}
                onChange={(v) => setRole(v as Member["role"])}
                options={[
                  { value: "MEMBER", label: "Membro" },
                  // RH cria só Membro: papel maior daria a quem cadastra o poder de criar um chefe com a senha que ele mesmo define.
                  ...(isOwner
                    ? [
                        { value: "SUPERVISOR", label: "Supervisor" },
                        { value: "MANAGER", label: "Gerente" },
                        { value: "OWNER", label: "Dono" },
                      ]
                    : []),
                ]}
              />
            </div>
            <div className="space-y-3 border-t border-neutral-200 pt-3 dark:border-neutral-800">
              <p className="text-xs font-medium tracking-wide text-neutral-400 uppercase dark:text-neutral-500">Celular e conta (opcional)</p>
              <div className="space-y-1">
                <label className="field-label">Gmail</label>
                <input type="email" value={gmail} onChange={(e) => setGmail(e.target.value)} placeholder="pessoa@gmail.com" className="field-input" />
              </div>
              <div className="space-y-1">
                <label className="field-label">Senha do Gmail</label>
                <PasswordInput value={gmailPassword} onChange={setGmailPassword} />
              </div>
              <div className="space-y-1">
                <PhoneInput label="Número do celular" value={phoneNumber} onChange={setPhoneNumber} readOnly={pickedDevices.length > 0} />
                <p className="text-xs text-neutral-400 dark:text-neutral-500">
                  Se o número já existir e estiver disponível, passa para esta pessoa.
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="field-label">Modelo do celular</label>
                  <AvailableDevicePicker
                    devices={availablePhones}
                    loading={loadingPhones}
                    model={phoneModel}
                    onModelChange={setPhoneModel}
                    picked={pickedDevices[0] ?? null}
                    onPick={(d) => {
                      setPickedDevices([d]);
                      setImei(d.imei ?? "");
                      setPhoneNumber(d.line ?? "");
                    }}
                    onClear={() => {
                      setPickedDevices([]);
                      setImei("");
                      setPhoneNumber("");
                    }}
                    onOpen={() => fetchAvailablePhones().then(setAvailablePhones).catch(() => {})}
                  />
                </div>
                <div className="space-y-1">
                  <label className="field-label">IMEI</label>
                  <input value={imei} onChange={(e) => setImei(e.target.value)} readOnly={pickedDevices.length > 0} inputMode="numeric" maxLength={20} placeholder="15 números" className="field-input read-only:opacity-70" />
                </div>
              </div>
            </div>
            {role !== "OWNER" && (
              <div className="space-y-1">
                <label className="field-label">Área</label>
                <Select
                  value={area}
                  onChange={(v) => setNewMemberArea(v as Member["area"])}
                  options={AREA_OPTIONS.map((o) => ({ value: o.value, label: `${o.label} — ${o.hint}` }))}
                />
              </div>
            )}

            {role === "MEMBER" && area === "VENDAS" && (
              <div className="flex items-center justify-between gap-4 border-t border-neutral-200 pt-4 dark:border-neutral-800">
                <div className="flex items-center gap-2">
                  <GraduationCap className="h-4 w-4 text-neutral-500 dark:text-neutral-400" strokeWidth={2} />
                  <span className="text-sm font-medium text-neutral-900 dark:text-neutral-100">Exigir treinamento</span>
                </div>
                <Switch
                  checked={newMemberAcademyRequired}
                  onChange={setNewMemberAcademyRequired}
                  label="Exigir treinamento na Academy"
                />
              </div>
            )}

            {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => {
                setOpen(false);
                setNewMemberAcademyRequired(true);
              }} className="btn-ghost">
                Cancelar
              </button>
              <button type="submit" disabled={loading || !email.trim()} className="btn-primary">
                {loading && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.5} />}
                {loading ? (
                  <span className="inline-flex items-center gap-1">
                    Adicionando
                    <LoadingDots />
                  </span>
                ) : (
                  "Adicionar"
                )}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {memberToRemove && (
        <ConfirmDialog
          title={`Remover ${memberToRemove.user.name}?`}
          description="A pessoa perde acesso imediatamente a esta organização. Essa ação não pode ser desfeita."
          confirmLabel="Remover"
          onClose={() => setMemberToRemove(null)}
          onConfirm={async () => {
            await removeMember(memberToRemove.user.id);
            setMemberToRemove(null);
          }}
        />
      )}

      {drawerAberto && usuarioSelecionado && (
        <MemberDrawer
          memberId={usuarioSelecionado.id}
          name={usuarioSelecionado.user.name}
          email={usuarioSelecionado.user.email}
          onClose={() => setDrawerAberto(false)}
        />
      )}

      {memberToDeactivate && (
        <DeactivateMemberDialog
          memberId={memberToDeactivate.id}
          memberName={memberToDeactivate.user.name}
          onClose={() => setMemberToDeactivate(null)}
          onConfirm={async () => {
            const ok = await setActive(memberToDeactivate.user.id, false);
            if (ok && memberToDeactivate.area === "VENDAS") setDeactivatedVendas(memberToDeactivate);
            setMemberToDeactivate(null);
          }}
        />
      )}

      {deactivatedVendas && (
        <Modal onClose={() => setDeactivatedVendas(null)} maxWidth="max-w-md">
          <div className="flex gap-4">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-50 dark:bg-amber-500/15">
              <UserX className="h-5 w-5 text-amber-600 dark:text-amber-400" strokeWidth={2} />
            </div>
            <div className="mt-0.5 flex-1">
              <h2 className="text-base font-semibold text-neutral-900 dark:text-neutral-100">
                Passar a carteira de {deactivatedVendas.user.name}?
              </h2>
              <p className="mt-2 text-sm leading-relaxed text-neutral-500 dark:text-neutral-400">
                Os clientes e negócios em andamento dela continuam no nome dela. Em Equipes dá pra escolher pra quem
                vão — tarefas e andamentos dos negócios transferidos seguem junto.
              </p>
            </div>
          </div>
          <div className="mt-6 flex justify-end gap-3">
            <button type="button" onClick={() => setDeactivatedVendas(null)} className="btn-secondary">
              Agora não
            </button>
            <Link
              href={`/configuracoes/equipes?from=${deactivatedVendas.user.id}#passar-carteira`}
              className="btn-primary"
              onClick={() => setDeactivatedVendas(null)}
            >
              Passar carteira
            </Link>
          </div>
        </Modal>
      )}

      {memberToReset && (
        <Modal
          onClose={() => {
            setMemberToReset(null);
            setNewPassword("");
            setResetError(null);
          }}
        >
          <h2 className="mb-2 text-lg font-semibold text-neutral-900 dark:text-neutral-100">
            Trocar a senha de {memberToReset.user.name}
          </h2>
          <p className="mb-3 text-sm text-neutral-600 dark:text-neutral-400">
            Defina a nova senha. A senha atual deixará de funcionar imediatamente.
          </p>
          <form onSubmit={resetMemberPassword} className="space-y-3">
            <div className="space-y-1">
              <label className="field-label">Nova senha</label>
              <PasswordInput value={newPassword} onChange={setNewPassword} required minLength={8} />
            </div>

            {resetError && <p className="text-sm text-red-600 dark:text-red-400">{resetError}</p>}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setMemberToReset(null);
                  setNewPassword("");
                  setResetError(null);
                }}
                className="btn-ghost"
              >
                Cancelar
              </button>
              <button type="submit" disabled={resetLoading || newPassword.length < 8} className="btn-primary">
                {resetLoading && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.5} />}
                {resetLoading ? (
                  <span className="inline-flex items-center gap-1">
                    Trocando
                    <LoadingDots />
                  </span>
                ) : (
                  "Trocar senha"
                )}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {memberToRename && (
        <Modal
          onClose={() => {
            setConfirmAcademyRequirement(false);
            setMemberToRename(null);
            setNewName("");
            setNewEmail("");
            setNewBirthDate("");
            setRenameError(null);
          }}
        >
          <h2 className="mb-4 text-lg font-semibold text-neutral-900 dark:text-neutral-100">
            Editar usuário
          </h2>
          <form onSubmit={renameMember} className="space-y-3">
            <div className="space-y-1">
              <label className="field-label">Nome</label>
              <input
                autoFocus
                required
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="field-input"
              />
            </div>
            <div className="space-y-1">
              <label className="field-label">E-mail</label>
              <input
                type="email"
                required
                disabled={!isOwner}
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                className="field-input"
              />
              <p className="text-xs text-neutral-400 dark:text-neutral-500">
                {isOwner ? "É o login da pessoa — trocar aqui muda com o que ela entra no CRM." : "É o login da pessoa — só o Dono pode alterar."}
              </p>
            </div>
            <div className="space-y-1">
              <label className="field-label">Data de nascimento (opcional)</label>
              <input
                type="date"
                value={newBirthDate}
                onChange={(e) => setNewBirthDate(e.target.value)}
                className="field-input"
              />
              <p className="text-xs text-neutral-400 dark:text-neutral-500">
                Usada pra mostrar os aniversariantes do mês no dashboard da TV.
              </p>
            </div>

            <div className="space-y-3 border-t border-neutral-200 pt-4 dark:border-neutral-800">
              {!extras.loaded && !renameError && <p className="text-xs text-neutral-400">Carregando Gmail e celular…</p>}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="field-label">Gmail</label>
                  <input
                    type="email"
                    disabled={!extras.loaded}
                    value={extras.gmail}
                    onChange={(e) => setExtras((x) => ({ ...x, gmail: e.target.value }))}
                    placeholder="nome@gmail.com"
                    className="field-input"
                  />
                </div>
                <div className="space-y-1">
                  <label className="field-label">Senha do Gmail</label>
                  <PasswordInput value={extras.gmailPw} onChange={(v) => setExtras((x) => ({ ...x, gmailPw: v }))} />
                  {extras.hadPassword && <p className="text-xs text-neutral-400 dark:text-neutral-500">Em branco = mantém a atual.</p>}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="field-label">Modelo do celular</label>
                  <input
                    disabled={!extras.loaded}
                    value={extras.model}
                    onChange={(e) => setExtras((x) => ({ ...x, model: e.target.value }))}
                    onBlur={() => setExtras((x) => ({ ...x, model: canonicalModel(x.model) }))}
                    list="phone-models"
                    placeholder="Escolha ou digite"
                    className="field-input"
                  />
                  <datalist id="phone-models">
                    {PHONE_MODELS.map((m) => <option key={m} value={m} />)}
                  </datalist>
                </div>
                <div className="space-y-1">
                  <label className="field-label">IMEI</label>
                  <input
                    disabled={!extras.loaded}
                    value={extras.imei}
                    onChange={(e) => setExtras((x) => ({ ...x, imei: e.target.value }))}
                    inputMode="numeric"
                    maxLength={20}
                    placeholder="15 números"
                    className="field-input"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="field-label">Linha do celular</label>
                <input
                  disabled={!extras.loaded}
                  value={extras.line}
                  onChange={(e) => setExtras((x) => ({ ...x, line: e.target.value }))}
                  placeholder="(67) 99999-9999"
                  className="field-input"
                />
              </div>
            </div>

            {isOwner && memberToRename.active && memberToRename.role === "MEMBER" && memberToRename.area === "VENDAS" && (
              <div className="flex items-center justify-between gap-4 border-t border-neutral-200 pt-4 dark:border-neutral-800">
                <div className="flex min-w-0 items-center gap-2">
                  <GraduationCap className="h-4 w-4 shrink-0 text-neutral-500 dark:text-neutral-400" strokeWidth={2} />
                  <p className="text-sm font-medium text-neutral-900 dark:text-neutral-100">Exigir treinamento</p>
                  {academyRequired && memberToRename.academyOnboardingStatus === "REQUIRED" && (
                    <Badge tone="warning" size="sm">Pendente</Badge>
                  )}
                  {academyRequired && memberToRename.academyOnboardingStatus === "STARTED" && (
                    <Badge tone="warning" size="sm">Em andamento</Badge>
                  )}
                  {!academyRequired && memberToRename.academyOnboardingStatus === "CRM_UNLOCKED" && (
                    <Badge tone="success" size="sm">Concluído</Badge>
                  )}
                </div>
                <Switch
                  checked={academyRequired}
                  onChange={setAcademyRequired}
                  label="Exigir treinamento antes de liberar o CRM"
                />
              </div>
            )}

            {renameError && <p className="text-sm text-red-600 dark:text-red-400">{renameError}</p>}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmAcademyRequirement(false);
                  setMemberToRename(null);
                  setNewName("");
                  setNewEmail("");
                  setNewBirthDate("");
                  setRenameError(null);
                }}
                className="btn-ghost"
              >
                Cancelar
              </button>
              <button type="submit" disabled={renameLoading || !newName.trim() || !newEmail.trim()} className="btn-primary">
                {renameLoading && <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.5} />}
                {renameLoading ? (
                  <span className="inline-flex items-center gap-1">
                    Salvando
                    <LoadingDots />
                  </span>
                ) : (
                  "Salvar"
                )}
              </button>
            </div>
          </form>
          {confirmAcademyRequirement && (
            <ConfirmDialog
              title={`Exigir treinamento de ${memberToRename.user.name}?`}
              description="O CRM ficará bloqueado até a pessoa chegar ao módulo de CRM na Academy."
              confirmLabel="Exigir treinamento"
              danger={false}
              onClose={() => setConfirmAcademyRequirement(false)}
              onConfirm={async () => {
                await saveMemberProfile();
              }}
            />
          )}
        </Modal>
      )}

      {resetSuccessName && (
        <Modal onClose={() => setResetSuccessName(null)}>
          <h2 className="mb-2 text-lg font-semibold text-neutral-900 dark:text-neutral-100">
            Senha alterada
          </h2>
          <p className="mb-4 text-sm text-neutral-600 dark:text-neutral-400">
            A senha de {resetSuccessName} foi alterada com sucesso.
          </p>
          <div className="flex justify-end">
            <button onClick={() => setResetSuccessName(null)} className="btn-primary">
              Fechar
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function FilterHeader({
  label,
  filterKey,
  active,
  openFilter,
  onToggle,
  children,
}: {
  label: string;
  filterKey: string;
  active: boolean;
  openFilter: string | null;
  onToggle: (key: string | null) => void;
  children: React.ReactNode;
}) {
  const open = openFilter === filterKey;

  return (
    <div className="relative min-w-0">
      <button
        type="button"
        onClick={() => onToggle(open ? null : filterKey)}
        className={`inline-flex max-w-full items-center gap-1 rounded px-1 py-0.5 text-left transition-colors hover:bg-neutral-100 hover:text-neutral-700 dark:hover:bg-neutral-800 dark:hover:text-neutral-200 ${active ? "text-brand dark:text-brand-light" : ""}`}
        aria-expanded={open}
        aria-haspopup="menu"
      >
        <span className="truncate">{label}</span>
        <Filter className="h-3 w-3 shrink-0" strokeWidth={active ? 2.5 : 2} />
      </button>
      {open && (
        <div className="absolute left-0 top-full z-30 mt-1 min-w-[170px] rounded-md border border-neutral-200 bg-white p-1 text-xs font-normal normal-case tracking-normal text-neutral-700 shadow-lg dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-200">
          {children}
        </div>
      )}
    </div>
  );
}

function FilterOption({ label, selected, onClick }: { label: string; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={selected}
      onClick={onClick}
      className={`block w-full rounded px-2 py-1.5 text-left transition-colors hover:bg-neutral-100 dark:hover:bg-neutral-800 ${selected ? "font-medium text-brand dark:text-brand-light" : ""}`}
    >
      {label}
    </button>
  );
}

/** Resumo de uma linha da coluna "Meta e ranking": as 3 opções como pílulas,
 * acesas quando ligadas — dá pra bater o olho sem abrir a janela. */
function GoalRankingSummary({ member }: { member: Member }) {
  const items: [string, boolean, string][] = [
    ["Meta", member.countsTowardGoal, "Conta na meta"],
    ["Pódio", member.showInPodium, "Aparece no pódio (top 3) da TV principal"],
    ["Ranking", member.showInMonthRanking, "Aparece no Ranking do mês (TV interna)"],
  ];
  return (
    <span className="flex min-w-0 flex-wrap gap-1">
      {items.map(([label, on, title]) => (
        <span
          key={label}
          title={`${title}: ${on ? "sim" : "não"}`}
          className={`rounded px-1 py-0.5 text-[10px] leading-none font-medium ${
            on
              ? "bg-brand-light text-brand"
              : "bg-neutral-100 text-neutral-400 line-through dark:bg-neutral-800 dark:text-neutral-500"
          }`}
        >
          {label}
        </span>
      ))}
    </span>
  );
}

function GoalRankingToggle({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-md border border-neutral-200 p-3 dark:border-neutral-800">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 rounded border-neutral-300 dark:border-neutral-700"
      />
      <span>
        <span className="block text-sm font-medium text-neutral-900 dark:text-neutral-100">{label}</span>
        <span className="block text-xs text-neutral-500 dark:text-neutral-400">{description}</span>
      </span>
    </label>
  );
}
