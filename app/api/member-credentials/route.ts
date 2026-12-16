import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { runWithTenant } from "@/lib/tenant-context";
import { logAudit } from "@/lib/audit-log";
import { getClientIp } from "@/lib/rate-limit";
import { requirePhoneDeviceAccess } from "@/lib/phone-devices/access";
import { credentialSelect, listCredentials, parseCredentialBody, toCredentialRow } from "@/lib/phone-devices/credentials";
import { encryptCredential } from "@/lib/security/credential-crypto";
import { Prisma } from "@/app/generated/prisma/client";

export const dynamic = "force-dynamic";

/** Contas de um membro (sem a senha — essa só pela rota de "mostrar", que audita). */
export async function GET(req: Request) {
  const access = await requirePhoneDeviceAccess();
  if (!access.ok) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });
  const memberId = new URL(req.url).searchParams.get("memberId");
  if (!memberId) return NextResponse.json({ error: "Membro é obrigatório" }, { status: 400 });

  return runWithTenant(access.organizationId, async () => {
    const all = await listCredentials(access.organizationId);
    return NextResponse.json({ credentials: all.filter((c) => c.memberId === memberId) });
  });
}

export async function POST(req: Request) {
  const access = await requirePhoneDeviceAccess();
  if (!access.ok) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });

  const parsed = parseCredentialBody(await req.json().catch(() => null), false);
  if ("error" in parsed) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { memberId, system, username, password, notes } = parsed.data;

  let passwordEnc: string | null = null;
  if (password) {
    try {
      passwordEnc = encryptCredential(password);
    } catch {
      return NextResponse.json({ error: "Criptografia não configurada no servidor (CREDENTIALS_ENCRYPTION_KEY)." }, { status: 503 });
    }
  }

  return runWithTenant(access.organizationId, async () => {
    const member = await prisma.organizationUser.findFirst({ where: { id: memberId!, organizationId: access.organizationId }, select: { id: true } });
    if (!member) return NextResponse.json({ error: "Membro não encontrado" }, { status: 400 });
    try {
      const created = await prisma.memberCredential.create({
        data: { organizationId: access.organizationId, memberId: memberId!, system: system!, username: username!, passwordEnc, notes: notes ?? null },
        select: credentialSelect,
      });
      await logAudit({
        organizationId: access.organizationId, actorUserId: access.userId, actorName: access.actorName, action: "CREDENTIAL_CREATED",
        targetType: "MemberCredential", targetId: created.id, targetLabel: `${created.system} · ${created.member.user.name}`, ip: getClientIp(req),
      });
      return NextResponse.json({ credential: toCredentialRow(created, passwordEnc != null) }, { status: 201 });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        return NextResponse.json({ error: "Este membro já tem uma conta nesse sistema" }, { status: 409 });
      }
      throw e;
    }
  });
}
