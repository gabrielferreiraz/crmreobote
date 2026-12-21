import { ensureBrazilianMobileNinthDigit, normalizePhoneNumber } from "@/lib/phone-normalize";
import { effectiveStatus, type DeviceRow } from "./types";

type LineDevice = Pick<DeviceRow, "id" | "model" | "imei1" | "imei2" | "line1" | "line2" | "status" | "holderMemberId" | "holderName">;

export type LinePlan<D> =
  /** Número ainda não cadastrado: cria o aparelho com ele. */
  | { kind: "NEW" }
  /** O aparelho disponível que já tem o número passa inteiro para a pessoa. */
  | { kind: "ASSIGN"; device: D; fillImei: boolean }
  /** A pessoa recebe outro aparelho: só o número sai do aparelho disponível e vai para o novo. */
  | { kind: "MOVE"; device: D; field: "line1" | "line2"; value: string }
  | { kind: "BLOCKED"; device: D };

/** Só os dígitos, com o 9. A linha guardada pode ter a operadora escrita junto ("(67) 99999-0000 Vivo"). */
function lineKey(raw: string | null): string | null {
  return ensureBrazilianMobileNinthDigit(normalizePhoneNumber(raw));
}

/** Decide o que fazer com o número informado no cadastro de um usuário. `number` já vem normalizado. */
export function planLine<D extends LineDevice>(devices: D[], number: string, model: string | null, imei: string | null): LinePlan<D> {
  const matches = devices.filter((d) => lineKey(d.line1) === number || lineKey(d.line2) === number);
  if (matches.length === 0) return { kind: "NEW" };

  const inUse = matches.find((d) => effectiveStatus(d) === "EM_USO");
  if (inUse) return { kind: "BLOCKED", device: inUse };
  const device = matches.find((d) => effectiveStatus(d) === "DISPONIVEL" && !d.holderMemberId && !d.holderName);
  if (!device) return { kind: "BLOCKED", device: matches[0] };

  const hasImei = Boolean(device.imei1 || device.imei2);
  const sameModel = !model || model.trim().toLowerCase() === device.model.trim().toLowerCase();
  const sameDevice = imei && hasImei ? device.imei1 === imei || device.imei2 === imei : sameModel;
  if (sameDevice) return { kind: "ASSIGN", device, fillImei: Boolean(imei) && !hasImei };

  const field = lineKey(device.line1) === number ? "line1" : "line2";
  return { kind: "MOVE", device, field, value: device[field]! };
}
