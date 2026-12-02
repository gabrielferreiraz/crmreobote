/**
 * Quais escritas no banco podem mudar os cupons de alguém — sem importar o Prisma
 * (é chamado de dentro do próprio cliente Prisma, ver lib/prisma.ts).
 *
 * Cupom depende só de: negócio GANHO, quem é o responsável, o valor e a data do
 * ganho, mais a divisão do negócio entre responsáveis. Então:
 *  - criar/apagar/upsert de negócio e qualquer escrita em DealParticipant disparam sempre;
 *  - atualizar negócio só dispara se o update mexe em status, valor, responsável ou data
 *    do ganho (o resto — mover etapa, anotar, tarefa — acontece o tempo todo e não muda cupom).
 */

const DEAL_FIELDS_THAT_MOVE_COUPONS = ["status", "value", "ownerId", "closedAt", "organizationId"];
const WRITE_OPERATIONS = new Set(["create", "createMany", "createManyAndReturn", "update", "updateMany", "updateManyAndReturn", "upsert", "delete", "deleteMany"]);

export function isCouponRelevantWrite(model: string | undefined, operation: string, args: unknown): boolean {
  if (!model || !WRITE_OPERATIONS.has(operation)) return false;
  if (model === "DealParticipant") return true;
  if (model !== "Deal") return false;

  if (operation === "update" || operation === "updateMany" || operation === "updateManyAndReturn") {
    const data = (args as { data?: Record<string, unknown> } | undefined)?.data;
    if (!data) return true;
    return DEAL_FIELDS_THAT_MOVE_COUPONS.some((field) => field in data);
  }
  // create, createMany, upsert, delete, deleteMany: pode nascer ganho ou tirar um ganho da conta.
  return true;
}
