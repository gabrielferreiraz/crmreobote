import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/app/generated/prisma/client";
import type { CredentialRow } from "./types";

// passwordEnc fica FORA do select de propósito: a senha cifrada nunca sai do servidor
// por aqui — só a rota de "mostrar senha" (que audita) a decifra.
export const credentialSelect = {
  id: true,
  memberId: true,
  system: true,
  username: true,
  notes: true,
  member: { select: { area: true, active: true, user: { select: { name: true, email: true } } } },
} satisfies Prisma.MemberCredentialSelect;

type Selected = Prisma.MemberCredentialGetPayload<{ select: typeof credentialSelect }>;

export function toCredentialRow(c: Selected, hasPassword: boolean): CredentialRow {
  return {
    id: c.id,
    memberId: c.memberId,
    memberName: c.member.user.name,
    memberEmail: c.member.user.email,
    memberArea: c.member.area,
    memberActive: c.member.active,
    system: c.system,
    username: c.username,
    hasPassword,
    notes: c.notes,
  };
}

/** Chamar dentro de runWithTenant. */
export async function listCredentials(organizationId: string): Promise<CredentialRow[]> {
  const rows = await prisma.memberCredential.findMany({
    where: { organizationId },
    select: { ...credentialSelect, passwordEnc: true },
    orderBy: [{ member: { user: { name: "asc" } } }, { system: "asc" }],
  });
  return rows.map(({ passwordEnc, ...c }) => toCredentialRow(c, passwordEnc != null));
}

type Result = { data: { system?: string; username?: string; password?: string | null; notes?: string | null; memberId?: string } } | { error: string };

/** Valida o corpo do POST/PATCH. Na criação, membro, sistema e usuário são obrigatórios. */
export function parseCredentialBody(body: unknown, partial: boolean): Result {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "Dados inválidos" };
  const b = body as Record<string, unknown>;
  const out: { system?: string; username?: string; password?: string | null; notes?: string | null; memberId?: string } = {};
  const str = (v: unknown, max: number, label: string): string | null | undefined => {
    if (v === undefined) return undefined;
    if (v === null) return null;
    if (typeof v !== "string") throw new Error(`${label} inválido`);
    const t = v.trim();
    if (t.length > max) throw new Error(`${label} longo demais`);
    return t === "" ? null : t;
  };
  try {
    const system = str(b.system, 60, "Sistema");
    const username = str(b.username, 200, "Usuário");
    const notes = str(b.notes, 500, "Observações");
    // Senha: não faz trim (espaço pode fazer parte); vazio = não alterar/ sem senha.
    let password: string | null | undefined;
    if (b.password !== undefined) {
      if (b.password !== null && typeof b.password !== "string") return { error: "Senha inválida" };
      if (typeof b.password === "string" && b.password.length > 200) return { error: "Senha longa demais" };
      password = b.password === "" ? undefined : (b.password as string | null);
    }
    if (system !== undefined) { if (!system) return { error: "Sistema é obrigatório" }; out.system = system; }
    if (username !== undefined) { if (!username) return { error: "Usuário é obrigatório" }; out.username = username; }
    if (notes !== undefined) out.notes = notes;
    if (password !== undefined) out.password = password;
    if (!partial) {
      if (typeof b.memberId !== "string" || !b.memberId) return { error: "Membro é obrigatório" };
      if (!out.system || !out.username) return { error: "Sistema e usuário são obrigatórios" };
      out.memberId = b.memberId;
    }
    return { data: out };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Dados inválidos" };
  }
}
