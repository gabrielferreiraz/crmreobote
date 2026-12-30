import { prisma } from "@/lib/prisma";
import { sendPushToUser } from "@/lib/push";

/**
 * Usuário criado sem número de celular: deixa uma tarefa-lembrete no sino e manda um push
 * para quem criou, para cadastrar o número depois em Celulares e Tablets.
 * Chamar dentro de runWithTenant, depois de atribuir os aparelhos.
 * O push sai em segundo plano e nunca derruba a criação do usuário.
 */
export async function remindMissingPhoneNumber(params: {
  organizationId: string;
  memberId: string;
  memberName: string;
  notifyUserId: string;
}): Promise<boolean> {
  const { organizationId, memberId, memberName, notifyUserId } = params;
  const withLine = await prisma.phoneDevice.count({ where: { organizationId, holderMemberId: memberId, line1: { not: null } } });
  if (withLine > 0) return false;

  await prisma.task
    .create({
      data: {
        organizationId,
        ownerId: notifyUserId,
        type: "OTHER",
        title: `Cadastrar número do celular: ${memberName}`,
        description: "Usuário criado sem número de celular. Cadastre em Celulares e Tablets e conclua esta tarefa.",
        dueAt: new Date(),
      },
    })
    .catch((err) => console.error("[members] falha ao criar lembrete do número do celular", err));

  sendPushToUser(notifyUserId, {
    title: "Cadastrar número do celular",
    body: `${memberName} foi criado sem número de celular.`,
    url: "/celulares",
  }).catch((err) => console.error("[members] falha ao mandar push do número do celular", err));
  return true;
}
