-- Funil de Expectativa (metas por consultor) — aditiva, não mexe em dado existente.

-- Confirmação de ligação atendida/não atendida (Activity.type = CALL).
-- Campo PRÓPRIO, não reaproveita ActivityMeetingOutcome (ver comentário no
-- schema.prisma pro motivo: lá, null é lido como "atendeu"; aqui precisa
-- ser o oposto, pra não inflar o histórico de ligações legadas).
CREATE TYPE "CallOutcome" AS ENUM ('ANSWERED', 'NOT_ANSWERED');

ALTER TABLE "Activity" ADD COLUMN "callOutcome" "CallOutcome";

-- Negócios OPEN parados numa etapa marcada assim contam como "negociação
-- quente" no Funil de Expectativa. Default false — não muda nenhum negócio
-- existente até o admin marcar a etapa em Configurações → Pipeline.
ALTER TABLE "PipelineStage" ADD COLUMN     "countsAsHotDeal" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "ConsultantFunnelGoal" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "targetValue" DECIMAL(14,2) NOT NULL,
    "averageTicket" DECIMAL(14,2) NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConsultantFunnelGoal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ConsultantFunnelGoal_organizationId_userId_year_month_key" ON "ConsultantFunnelGoal"("organizationId", "userId", "year", "month");

-- CreateIndex
CREATE INDEX "ConsultantFunnelGoal_organizationId_year_month_idx" ON "ConsultantFunnelGoal"("organizationId", "year", "month");

-- AddForeignKey
ALTER TABLE "ConsultantFunnelGoal" ADD CONSTRAINT "ConsultantFunnelGoal_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConsultantFunnelGoal" ADD CONSTRAINT "ConsultantFunnelGoal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConsultantFunnelGoal" ADD CONSTRAINT "ConsultantFunnelGoal_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- RLS (mesmo padrão de MonthlyGoal/ServopaCampaign — ver lib/tenant-context.ts)
ALTER TABLE "ConsultantFunnelGoal" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ConsultantFunnelGoal" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ConsultantFunnelGoal"
  USING ("organizationId" = current_setting('app.current_organization_id', true))
  WITH CHECK ("organizationId" = current_setting('app.current_organization_id', true));
