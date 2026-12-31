import { prisma } from "@/lib/prisma";
import { requireApiKey } from "@/lib/require-api-key";
import { runWithTenant } from "@/lib/tenant-context";
import { rateLimitOrResponse } from "@/lib/rate-limit";
import { apiSuccess, apiError } from "@/lib/api/v1-response";
import { canonicalModel } from "@/lib/phone-devices/models";

export const dynamic = "force-dynamic";

/**
 * As chaves de API não têm escopo: qualquer uma vale em todo o /api/v1. Como
 * esta rota muda o inventário, só aceita a chave criada com este nome.
 */
const KEY_NAME = "Preparo de celulares";

/** Só a chave do preparo passa, com limite de chamadas. Devolve o acesso ou a resposta de erro. */
async function authorize(req: Request, action: string, limit: number) {
  const access = await requireApiKey(req);
  if (!access.ok) return apiError("Chave de API inválida ou revogada", 401);
  if (access.apiKeyName.trim().toLowerCase() !== KEY_NAME.toLowerCase()) return apiError(`Use uma chave chamada "${KEY_NAME}"`, 403);
  return rateLimitOrResponse(`apikey:${access.apiKeyId}:${action}`, limit, 60_000) ?? access;
}

function activeMember(organizationId: string, email: string) {
  return prisma.organizationUser.findFirst({
    where: { organizationId, active: true, user: { email: { equals: email, mode: "insensitive" } } },
    select: { id: true },
  });
}

/**
 * Ficha do consultor (?email=) para o preparo do celular: Gmail a usar e dados
 * de referência. Das contas sai só o usuário, nunca a senha.
 */
export async function GET(req: Request) {
  const access = await authorize(req, "consultant", 60);
  if (access instanceof Response) return access;

  const email = (new URL(req.url).searchParams.get("email") ?? "").trim().slice(0, 100);
  if (!email) return apiError("Informe email", 400);

  return runWithTenant(access.organizationId, async () => {
    const { organizationId } = access;
    const found = await activeMember(organizationId, email);
    if (!found) return apiError("Consultor ativo não encontrado", 404);
    const member = await prisma.organizationUser.findFirstOrThrow({
      where: { id: found.id, organizationId },
      select: {
        role: true,
        area: true,
        team: { select: { name: true } },
        credentials: { select: { system: true, username: true }, orderBy: { system: "asc" } },
        heldPhoneDevices: {
          where: { organizationId },
          select: { type: true, model: true, serial: true, imei1: true, line1: true, line2: true },
        },
        user: {
          select: {
            birthDate: true,
            acceptedTerm: true,
            digitalCard: { select: { organizationId: true, jobTitle: true, phone: true, whatsapp: true } },
            whatsappInstances: { where: { organizationId, kind: "PERSONAL" }, select: { phoneNumber: true } },
          },
        },
      },
    });
    const card = member.user.digitalCard?.organizationId === organizationId ? member.user.digitalCard : null;

    return apiSuccess({
      gmail: member.credentials.find((c) => c.system === "Gmail")?.username ?? null,
      birthDate: member.user.birthDate?.toISOString().slice(0, 10) ?? null,
      role: member.role,
      area: member.area,
      team: member.team?.name ?? null,
      jobTitle: card?.jobTitle ?? null,
      phone: card?.phone ?? null,
      whatsapp: card?.whatsapp ?? null,
      crmWhatsapp: member.user.whatsappInstances.map((i) => i.phoneNumber).find(Boolean) ?? null,
      acceptedTerm: member.user.acceptedTerm,
      accounts: member.credentials,
      devices: member.heldPhoneDevices,
    });
  });
}

/**
 * Registra a entrega de um celular preparado pelo Reobote Device Manager.
 * Corpo: { email, model, serial }. Repetir a chamada não duplica o aparelho.
 */
export async function POST(req: Request) {
  const access = await authorize(req, "devices", 30);
  if (access instanceof Response) return access;

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const field = (name: string) => {
    const value = body?.[name];
    return typeof value === "string" ? value.trim().slice(0, 100) : "";
  };
  const email = field("email");
  const serial = field("serial");
  const model = canonicalModel(field("model"));
  if (!email || !serial || !model) return apiError("Informe email, model e serial", 400);

  return runWithTenant(access.organizationId, async () => {
    const organizationId = access.organizationId;
    const holder = await activeMember(organizationId, email);
    if (!holder) return apiError("Consultor ativo não encontrado", 404);

    const bySerial = await prisma.phoneDevice.findMany({ where: { organizationId, serial }, take: 2 });
    if (bySerial.length > 1) return apiError("Há mais de um aparelho com este serial. Corrija em Celulares.", 409);
    let device = bySerial[0];
    if (device?.holderMemberId && device.holderMemberId !== holder.id) {
      return apiError("Este aparelho está com outra pessoa. Corrija em Celulares antes de entregar.", 409);
    }
    if (!device) {
      // Aproveita o cadastro feito antes da entrega, ainda sem serial.
      const pending = await prisma.phoneDevice.findMany({
        where: { organizationId, holderMemberId: holder.id, type: "CELULAR", model, serial: null },
        take: 2,
      });
      if (pending.length > 1) return apiError("O consultor tem mais de um aparelho sem serial. Preencha em Celulares.", 409);
      device = pending[0];
    }

    const delivery = { serial, status: "EM_USO" as const, holderMemberId: holder.id, holderName: null };
    const saved = device
      ? await prisma.phoneDevice.update({
          where: { id: device.id, organizationId },
          data: { ...delivery, deliveredAt: device.deliveredAt ?? new Date() },
        })
      : await prisma.phoneDevice.create({
          data: { ...delivery, organizationId, type: "CELULAR", model, deliveredAt: new Date() },
        });

    return apiSuccess({ id: saved.id, created: !device }, device ? 200 : 201);
  });
}
