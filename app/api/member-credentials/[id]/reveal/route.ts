import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { runWithTenant } from "@/lib/tenant-context";
import { logAudit } from "@/lib/audit-log";
import { getClientIp } from "@/lib/rate-limit";
import { requirePhoneDeviceAccess } from "@/lib/phone-devices/access";
import { decryptCredential } from "@/lib/security/credential-crypto";

export const dynamic = "force-dynamic";

/** Devolve UMA senha decifrada e registra no log de auditoria quem a viu. Só RH e Dono. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const access = await requirePhoneDeviceAccess();
  if (!access.ok) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });

  return runWithTenant(access.organizationId, async () => {
    const cred = await prisma.memberCredential.findFirst({
      where: { id, organizationId: access.organizationId },
      select: { id: true, system: true, passwordEnc: true, member: { select: { user: { select: { name: true } } } } },
    });
    if (!cred || !cred.passwordEnc) return NextResponse.json({ error: "Sem senha cadastrada" }, { status: 404 });

    let password: string;
    try {
      password = decryptCredential(cred.passwordEnc);
    } catch {
      return NextResponse.json({ error: "Não foi possível decifrar (chave de criptografia ausente ou diferente)." }, { status: 503 });
    }

    await logAudit({
      organizationId: access.organizationId, actorUserId: access.userId, actorName: access.actorName, action: "CREDENTIAL_PASSWORD_VIEWED",
      targetType: "MemberCredential", targetId: id, targetLabel: `${cred.system} · ${cred.member.user.name}`, ip: getClientIp(req),
    });
    return NextResponse.json({ password }, { headers: { "Cache-Control": "no-store" } });
  });
}
