/**
 * Rotina geral de cupons: recalcula todos os consultores de todas as organizações.
 * Uso: npx tsx --env-file=.env scripts/sync-coupons.ts
 * Rode depois do deploy (carga inicial da tabela) e sempre que mudar COUPON_START_DATE.
 */
import { prismaRaw } from "@/lib/prisma";
import { syncOrganizationCoupons } from "@/lib/coupons";

async function main() {
  const orgs = await prismaRaw.organization.findMany({ select: { id: true, name: true } });
  for (const org of orgs) {
    const result = await syncOrganizationCoupons(org.id);
    console.log(`${org.name}: ${result.checked} consultores conferidos, ${result.changed} atualizados`);
  }
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
