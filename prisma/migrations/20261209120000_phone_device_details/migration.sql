-- Detalhes dos celulares/tablets + contas (senhas cifradas) dos membros.
-- Migration aditiva: só acrescenta valores, colunas, índices e uma tabela nova.

ALTER TYPE "PhoneDeviceStatus" ADD VALUE 'PERDIDO';

CREATE TYPE "PhoneDeviceCheck" AS ENUM ('OK', 'NAO_ACHOU');

ALTER TABLE "PhoneDevice"
  ADD COLUMN "serial" TEXT,
  ADD COLUMN "storage" TEXT,
  ADD COLUMN "line1" TEXT,
  ADD COLUMN "line2" TEXT,
  ADD COLUMN "inventoryCheck" "PhoneDeviceCheck",
  ADD COLUMN "holderMemberId" TEXT,
  ADD COLUMN "holderName" TEXT,
  ADD COLUMN "deliveredAt" TIMESTAMP(3),
  ADD COLUMN "accessories" TEXT,
  ADD COLUMN "installmentCount" INTEGER,
  ADD COLUMN "installmentValue" DECIMAL(12,2),
  ADD COLUMN "installmentsPaid" INTEGER,
  ADD COLUMN "deductFromCommission" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "paymentNotes" TEXT,
  ADD COLUMN "context" TEXT;

CREATE UNIQUE INDEX "PhoneDevice_organizationId_imei1_key" ON "PhoneDevice"("organizationId", "imei1");
CREATE UNIQUE INDEX "PhoneDevice_organizationId_imei2_key" ON "PhoneDevice"("organizationId", "imei2");
CREATE INDEX "PhoneDevice_holderMemberId_idx" ON "PhoneDevice"("holderMemberId");

ALTER TABLE "PhoneDevice" ADD CONSTRAINT "PhoneDevice_holderMemberId_fkey" FOREIGN KEY ("holderMemberId") REFERENCES "OrganizationUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "MemberCredential" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "memberId" TEXT NOT NULL,
    "system" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "passwordEnc" TEXT,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MemberCredential_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MemberCredential_memberId_system_key" ON "MemberCredential"("memberId", "system");
CREATE INDEX "MemberCredential_organizationId_idx" ON "MemberCredential"("organizationId");

ALTER TABLE "MemberCredential" ADD CONSTRAINT "MemberCredential_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MemberCredential" ADD CONSTRAINT "MemberCredential_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "OrganizationUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "MemberCredential" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MemberCredential" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "MemberCredential"
  USING ("organizationId" = current_setting('app.current_organization_id', true))
  WITH CHECK ("organizationId" = current_setting('app.current_organization_id', true));
