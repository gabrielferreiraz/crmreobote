import { canonicalModel } from "./models";
import { CHECK_LABELS, CONDITION_LABELS, HOLDER_KIND_LABELS, STATUS_LABELS, TYPE_LABELS } from "./types";

type Result = { data: Record<string, unknown> } | { error: string };

function text(v: unknown): string | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== "string") throw new Error("Texto inválido");
  const t = v.trim();
  return t === "" ? null : t.slice(0, 500);
}

function oneOf<T extends string>(v: unknown, labels: Record<T, string>, nullable = false): T | null | undefined {
  if (v === undefined) return undefined;
  if (v === null || v === "") {
    if (nullable) return null;
    throw new Error("Valor obrigatório");
  }
  if (typeof v !== "string" || !(v in labels)) throw new Error("Opção inválida");
  return v as T;
}

function canonicalModelOrUndefined(v: string | null | undefined) {
  return typeof v === "string" ? canonicalModel(v) : v;
}

/** Valida o corpo do POST/PATCH. No POST, tipo e modelo são obrigatórios. */
export function parseDeviceBody(body: unknown, partial: boolean): Result {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Dados inválidos" };
  const b = body as Record<string, unknown>;
  try {
    const data: Record<string, unknown> = {
      type: oneOf(b.type, TYPE_LABELS),
      status: oneOf(b.status, STATUS_LABELS),
      condition: oneOf(b.condition, CONDITION_LABELS),
      inventoryCheck: oneOf(b.inventoryCheck, CHECK_LABELS, true),
      holderKind: oneOf(b.holderKind, HOLDER_KIND_LABELS),
      model: canonicalModelOrUndefined(text(b.model)),
      brand: text(b.brand),
      serial: text(b.serial),
      imei1: text(b.imei1),
      imei2: text(b.imei2),
      storage: text(b.storage),
      line1: text(b.line1),
      line2: text(b.line2),
      holderMemberId: text(b.holderMemberId),
      holderName: text(b.holderName),
      accessories: text(b.accessories),
      paymentNotes: text(b.paymentNotes),
      context: text(b.context),
      notes: text(b.notes),
    };
    if (b.deductFromCommission !== undefined) {
      if (typeof b.deductFromCommission !== "boolean") return { error: "Opção inválida" };
      data.deductFromCommission = b.deductFromCommission;
    }
    if (b.deliveredAt !== undefined) {
      if (b.deliveredAt === null || b.deliveredAt === "") data.deliveredAt = null;
      else if (typeof b.deliveredAt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(b.deliveredAt)) data.deliveredAt = new Date(`${b.deliveredAt}T12:00:00.000Z`);
      else return { error: "Data inválida" };
    }
    for (const k of Object.keys(data)) if (data[k] === undefined) delete data[k];
    if (!partial && (!data.type || !data.model)) return { error: "Tipo e modelo são obrigatórios" };
    if ("model" in data && data.model === null) return { error: "Modelo é obrigatório" };
    return { data };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Dados inválidos" };
  }
}
