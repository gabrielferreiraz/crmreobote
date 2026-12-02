-- Cupons de participação dos consultores: uma linha por consultor por
-- organização, derivada das vendas ganhas. Migration aditiva: cria somente
-- esta tabela (nenhuma existente é alterada).

CREATE TABLE "ConsultantCoupon" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "totalSales" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "coupons" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConsultantCoupon_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ConsultantCoupon_organizationId_userId_key" ON "ConsultantCoupon"("organizationId", "userId");
CREATE INDEX "ConsultantCoupon_organizationId_coupons_idx" ON "ConsultantCoupon"("organizationId", "coupons");

ALTER TABLE "ConsultantCoupon" ADD CONSTRAINT "ConsultantCoupon_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ConsultantCoupon" ADD CONSTRAINT "ConsultantCoupon_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ConsultantCoupon" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ConsultantCoupon" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "ConsultantCoupon"
  USING ("organizationId" = current_setting('app.current_organization_id', true))
  WITH CHECK ("organizationId" = current_setting('app.current_organization_id', true));
