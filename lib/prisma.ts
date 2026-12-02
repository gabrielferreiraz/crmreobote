import { PrismaClient } from "@/app/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { GLOBAL_OMIT } from "@/lib/prisma-omit";
import { isCouponRelevantWrite } from "@/lib/coupon-triggers";
import {
  getCurrentOrganizationId,
  getCurrentUserId,
  getCurrentInstanceName,
  getCurrentApiKeyHash,
  getCurrentMetaPageId,
  getCurrentTvLinkTokenHash,
  getCurrentCardSlug,
  getCurrentAcademyCredentialHash,
  getCurrentServopaWorkerKeyHash,
} from "@/lib/tenant-context";

// Tipo derivado do cliente de fato criado — carrega a config de `omit` global
// (lib/prisma-omit.ts); `PrismaClient` puro não a conhece e daria erro de tipo.
type BaseClient = ReturnType<typeof createBaseClient>;

function createBaseClient() {
  const adapter = new PrismaPg(
    {
      connectionString: process.env.DATABASE_URL_APP ?? process.env.DATABASE_URL,
      keepAlive: true,
      max: 20,
    },
    {
      onPoolError: (err) => console.error("[pg pool error]", err),
      onConnectionError: (err) => console.error("[pg connection error]", err),
    },
  );

  // omit global: hash de senha nunca sai numa query por acaso (ver lib/prisma-omit.ts).
  return new PrismaClient({ adapter, omit: GLOBAL_OMIT });
}

/**
 * Segunda camada de proteção multi-tenant (além do `where: organizationId` em
 * cada query): antes de rodar qualquer operação, define `app.current_organization_id`
 * via SET LOCAL (escopado à mini-transação da própria operação) — as policies de
 * RLS no Postgres usam esse valor pra nunca devolver/gravar linha de outra
 * organização, mesmo que a query em si tenha esquecido o filtro.
 *
 * Se não houver organizationId nem userId no contexto (lib/tenant-context.ts) —
 * por exemplo, durante o cadastro de uma organização nova, antes de existir
 * sessão — a operação roda normalmente, sem SET LOCAL; nesse caso a proteção
 * continua sendo só o `where` de cada query, como já era antes.
 *
 * `app.current_user_id` também é definido (quando disponível) porque o login
 * (lib/auth.ts) precisa localizar a própria filiação (OrganizationUser) do
 * usuário antes de saber a qual organização ele pertence — a policy de RLS
 * dessa tabela permite ver a própria filiação por userId mesmo sem
 * organizationId definido ainda.
 *
 * `app.current_instance_name` é o mesmo tipo de bootstrap, só que pro webhook
 * do Evolution API (lib/whatsapp/webhook.ts): a requisição só traz o
 * instanceName, e a policy de WhatsAppInstance permite achar a própria linha
 * por ele antes de conhecer o organizationId.
 *
 * `app.current_api_key_hash` é o mesmo tipo de bootstrap, só que pra
 * autenticação de integração externa (lib/require-api-key.ts): a requisição
 * só traz o hash da API key, e a policy de ApiKey permite achar a própria
 * linha por ele antes de conhecer o organizationId.
 *
 * `app.current_meta_page_id` é o mesmo tipo de bootstrap, só que pro webhook
 * de Lead Ads da Meta (lib/tenant-context.ts's runWithMetaPageLookup): a
 * requisição só traz o pageId, e a policy de MetaAdsConnection permite achar
 * a própria linha por ele antes de conhecer o organizationId.
 *
 * `app.current_tv_link_token_hash` é o mesmo tipo de bootstrap, só que pro
 * link público (sem login) da TV (lib/require-tv-link.ts): a requisição só
 * traz o hash do token do link, e a policy de TvDisplayLink permite achar a
 * própria linha por ele antes de conhecer o organizationId.
 *
 * `app.current_card_slug` é o mesmo tipo de bootstrap, só que pro Cartão
 * Digital público (lib/require-digital-card.ts): a requisição só traz o
 * slug do cartão, e a policy de DigitalCard permite achar a própria linha
 * por slug+active antes de conhecer o organizationId. Diferente dos outros
 * bootstraps, slug não é secreto (é feito pra ser compartilhado) — não há
 * hash aqui, só o valor puro.
 *
 * `app.current_academy_credential_hash` é o mesmo tipo de bootstrap, só que
 * pro fluxo OAuth da Reobote Academy (lib/tenant-context.ts's
 * runWithAcademyCredentialLookup): a requisição só traz o hash de um `code`/
 * `access_token`/`refresh_token` opaco, e as policies de AcademyAuthCode/
 * AcademyAccessToken/AcademyRefreshToken permitem achar a própria linha por
 * ele antes de conhecer o organizationId — as três reaproveitam esta MESMA
 * variável (nunca duas são procuradas na mesma operação).
 *
 * `app.current_servopa_worker_key_hash` faz o bootstrap exclusivo do notebook
 * do robô de tabelas. Essa credencial não autentica nenhuma API genérica.
 */
function withTenantRls(client: BaseClient) {
  return client.$extends({
    name: "tenant-rls",
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          const organizationId = getCurrentOrganizationId();
          const userId = getCurrentUserId();
          const instanceName = getCurrentInstanceName();
          const apiKeyHash = getCurrentApiKeyHash();
          const metaPageId = getCurrentMetaPageId();
          const tvLinkTokenHash = getCurrentTvLinkTokenHash();
          const cardSlug = getCurrentCardSlug();
          const academyCredentialHash = getCurrentAcademyCredentialHash();
          const servopaWorkerKeyHash = getCurrentServopaWorkerKeyHash();
          if (!organizationId && !userId && !instanceName && !apiKeyHash && !metaPageId && !tvLinkTokenHash && !cardSlug && !academyCredentialHash && !servopaWorkerKeyHash) return query(args);

          // Importante: tem que ser a forma em array do $transaction, não
          // `$transaction(async (tx) => ...)`. Na forma de callback, `query(args)`
          // (a operação interceptada) NÃO roda dentro da transação de `tx` — ela
          // segue pela conexão normal do pool, então o `set_config(..., true)`
          // (escopado à transação) nunca chega a valer pra ela, e a RLS acaba
          // filtrando tudo silenciosamente (zero linhas, sem erro nenhum). A forma
          // em array agrupa todas as operações numa única transação/conexão real.
          //
          // As 9 chamadas set_config viram uma ÚNICA consulta (uma SELECT com 9
          // colunas, não 8 SELECTs) — banco é remoto (~40ms de ida-e-volta por
          // consulta), e cada uma dessas era uma ida-e-volta própria. Isso corta
          // de 11 idas-e-voltas por operação (BEGIN + 9 set_config + a consulta
          // de verdade + COMMIT) pra 4 (BEGIN + 1 set_config combinado + a
          // consulta + COMMIT) — em TODA operação do Prisma no app inteiro, não
          // só numa tela. Continua sendo uma única query parametrizada (sem
          // concatenar string à mão), só com várias chamadas de função no lugar
          // de várias declarações.
          //
          // maxWait/timeout acima do padrão (2s/5s) porque o Postgres é remoto e
          // uma conexão nova pode levar alguns segundos pra estabelecer — sem essa
          // folga, várias consultas em paralelo (ex.: a Home, que dispara ~9 de
          // uma vez) estouram o prazo padrão logo após o dev server reiniciar,
          // com o pool ainda frio.
          const [, result] = await client.$transaction(
            [
              client.$executeRaw`SELECT
                set_config('app.current_organization_id', ${organizationId ?? ""}, true),
                set_config('app.current_user_id', ${userId ?? ""}, true),
                set_config('app.current_instance_name', ${instanceName ?? ""}, true),
                set_config('app.current_api_key_hash', ${apiKeyHash ?? ""}, true),
                set_config('app.current_meta_page_id', ${metaPageId ?? ""}, true),
                set_config('app.current_tv_link_token_hash', ${tvLinkTokenHash ?? ""}, true),
                set_config('app.current_card_slug', ${cardSlug ?? ""}, true),
                set_config('app.current_academy_credential_hash', ${academyCredentialHash ?? ""}, true),
                set_config('app.current_servopa_worker_key_hash', ${servopaWorkerKeyHash ?? ""}, true)`,
              query(args),
            ],
            { maxWait: 10_000, timeout: 15_000 },
          );
          // Venda/divisão de venda mexida: os cupons dos consultores podem ter mudado (ver lib/coupons.ts).
          // Só agenda (com atraso e junta várias); não espera nem pode falhar esta operação.
          if (organizationId && isCouponRelevantWrite(model, operation, args)) {
            void import("@/lib/coupons").then((m) => m.scheduleCouponSync(organizationId)).catch(() => {});
          }
          return result;
        },
      },
    },
  });
}

type GlobalPrisma = {
  prismaRaw?: BaseClient;
  prisma?: ReturnType<typeof withTenantRls>;
};

const globalForPrisma = globalThis as unknown as GlobalPrisma;

/**
 * Cliente sem a extensão de RLS. Use apenas dentro de
 * `prismaRaw.$transaction(async (tx) => ...)` quando for preciso atomicidade real
 * entre múltiplos passos — chame `setTenantOnTx(tx, organizationId)` (lib/tenant-context.ts)
 * como primeira linha. Nunca use `prismaRaw` fora de uma transação interativa: ele
 * não tem a proteção de RLS.
 */
export const prismaRaw = globalForPrisma.prismaRaw ?? createBaseClient();

export const prisma = globalForPrisma.prisma ?? withTenantRls(prismaRaw);

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prismaRaw = prismaRaw;
  globalForPrisma.prisma = prisma;
}
