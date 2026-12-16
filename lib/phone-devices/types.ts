import { AREA_LABELS } from "@/lib/areas";

export const TYPE_LABELS = { CELULAR: "Celular", TABLET: "Tablet" } as const;
export const STATUS_LABELS = { DISPONIVEL: "Disponível", EM_USO: "Em uso", MANUTENCAO: "Manutenção", PERDIDO: "Perdido" } as const;
export const CONDITION_LABELS = { NOVO: "Novo", BOM: "Bom (usado)", REGULAR: "Regular", RUIM: "Ruim / defeito" } as const;
export const CHECK_LABELS = { OK: "OK", NAO_ACHOU: "Não achou" } as const;

export const HOLDER_KIND_LABELS = { COLABORADOR: "Colaborador", FUNCIONARIO: "Funcionário" } as const;
export type HolderKindValue = keyof typeof HOLDER_KIND_LABELS;
/** Sem responsável → Disponível; com responsável → Em uso. Manutenção e Perdido são exceções e continuam como estão. */
export function effectiveStatus(d: { status: DeviceStatusValue; holderMemberId: string | null; holderName: string | null }): DeviceStatusValue {
  if (d.status === "MANUTENCAO" || d.status === "PERDIDO") return d.status;
  return d.holderMemberId || d.holderName ? "EM_USO" : "DISPONIVEL";
}

export type DeviceTypeValue = keyof typeof TYPE_LABELS;
export type DeviceStatusValue = keyof typeof STATUS_LABELS;
export type DeviceConditionValue = keyof typeof CONDITION_LABELS;
export type DeviceCheckValue = keyof typeof CHECK_LABELS;

export type DeviceHolder = { id: string; name: string; email: string; area: keyof typeof AREA_LABELS; active: boolean };

/** Forma que a tela recebe (datas e dinheiro já convertidos para texto/número). */
export type DeviceRow = {
  id: string;
  type: DeviceTypeValue;
  model: string;
  brand: string | null;
  serial: string | null;
  imei1: string | null;
  imei2: string | null;
  storage: string | null;
  line1: string | null;
  line2: string | null;
  status: DeviceStatusValue;
  condition: DeviceConditionValue;
  inventoryCheck: DeviceCheckValue | null;
  holderKind: HolderKindValue;
  holderMemberId: string | null;
  holderName: string | null;
  holder: DeviceHolder | null;
  deliveredAt: string | null;
  accessories: string | null;
  deductFromCommission: boolean;
  paymentNotes: string | null;
  context: string | null;
  notes: string | null;
};

export type MemberOption = DeviceHolder;

/** Conta de um membro em outro sistema. A senha nunca vem junto: só `hasPassword`. */
export type CredentialRow = {
  id: string;
  memberId: string;
  memberName: string;
  memberEmail: string;
  memberArea: keyof typeof AREA_LABELS;
  memberActive: boolean;
  system: string;
  username: string;
  hasPassword: boolean;
  notes: string | null;
};

export const CREDENTIAL_SYSTEMS = ["Gmail", "Outlook", "Amplitude", "BotConversa", "Simulador", "Facebook", "Pipedrive"] as const;
