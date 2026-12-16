import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { runWithTenant } from "@/lib/tenant-context";
import { logAudit } from "@/lib/audit-log";
import { getClientIp } from "@/lib/rate-limit";
import { requirePhoneDeviceAccess } from "@/lib/phone-devices/access";
import { credentialSelect, parseCredentialBody, toCredentialRow } from "@/lib/phone-devices/credentials";
import { encryptCredential } from "@/lib/security/credential-crypto";
import { Prisma } from "@/app/generated/prisma/client";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requirePhoneDeviceAccess();
  if (!access.ok) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });

  const parsed = parseCredentialBody(await req.json().catch(() => null), true);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { system, username, password, notes } = parsed.data;

  const data: Prisma.MemberCredentialUpdateInput = {};
  if (system !== undefined) data.system = system;
  if (username !== undefined) data.username = username;
  if (notes !== undefined) data.notes = notes;
  if (password !== undefined) {
    try {
      data.passwordEnc = password === null ? null : encryptCredential(password);
    } catch {
      return NextResponse.json({ error: "Criptografia não configurada no servidor (CREDENTIALS_ENCRYPTION_KEY)." }, { status: 503 });
    }
  }

  return runWithTenant(access.organizationId, async () => {
    const existing = await prisma.memberCredential.findFirst({ where: { id, organizationId: access.organizationId }, select: { id: true } });
    if (!existing) return NextResponse.json({ error: "Conta não encontrada" }, { status: 404 });
    try {
      const updated = await prisma.memberCredential.update({ where: { id }, data, select: { ...credentialSelect, passwordEnc: true } });
      await logAudit({
        organizationId: access.organizationId, actorUserId: access.userId, actorName: access.actorName, action: "CREDENTIAL_UPDATED",
        targetType: "MemberCredential", targetId: id, targetLabel: `${updated.system} · ${updated.member.user.name}`,
        detail: password !== undefined ? "senha alterada" : null, ip: getClientIp(req),
      });
      const { passwordEnc, ...rest } = updated;
      return NextResponse.json({ credential: toCredentialRow(rest, passwordEnc != null) });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        return NextResponse.json({ error: "Este membro já tem uma conta nesse sistema" }, { status: 409 });
      }
      throw e;
    }
  });
}

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requirePhoneDeviceAccess();
  if (!access.ok) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });

  return runWithTenant(access.organizationId, async () => {
    const existing = await prisma.memberCredential.findFirst({ where: { id, organizationId: access.organizationId }, select: { id: true, system: true, member: { select: { user: { select: { name: true } } } } } });
    if (!existing) return NextResponse.json({ error: "Conta não encontrada" }, { status: 404 });
    await prisma.memberCredential.delete({ where: { id } });
    await logAudit({
      organizationId: access.organizationId, actorUserId: access.userId, actorName: access.actorName, action: "CREDENTIAL_DELETED",
      targetType: "MemberCredential", targetId: id, targetLabel: `${existing.system} · ${existing.member.user.name}`, ip: getClientIp(req),
    });
    return NextResponse.json({ ok: true });
  });
}
