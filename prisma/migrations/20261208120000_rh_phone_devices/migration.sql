-- Área Recursos Humanos + controle de celulares e tablets.
-- Migration aditiva: acrescenta um valor ao enum de área e cria uma tabela nova.

ALTER TYPE "UserArea" ADD VALUE 'RECURSOS_HUMANOS';

CREATE TYPE "PhoneDeviceType" AS ENUM ('CELULAR', 'TABLET');
CREATE TYPE "PhoneDeviceStatus" AS ENUM ('DISPONIVEL', 'EM_USO', 'MANUTENCAO');
CREATE TYPE "PhoneDeviceCondition" AS ENUM ('NOVO', 'BOM', 'REGULAR', 'RUIM');

CREATE TABLE "PhoneDevice" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "rhMemberId" TEXT,
    "type" "PhoneDeviceType" NOT NULL,
    "model" TEXT NOT NULL,
    "brand" TEXT,
    "imei1" TEXT,
    "imei2" TEXT,
    "status" "PhoneDeviceStatus" NOT NULL DEFAULT 'DISPONIVEL',
    "condition" "PhoneDeviceCondition" NOT NULL DEFAULT 'BOM',
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PhoneDevice_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PhoneDevice_organizationId_status_idx" ON "PhoneDevice"("organizationId", "status");
CREATE INDEX "PhoneDevice_rhMemberId_idx" ON "PhoneDevice"("rhMemberId");

ALTER TABLE "PhoneDevice" ADD CONSTRAINT "PhoneDevice_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PhoneDevice" ADD CONSTRAINT "PhoneDevice_rhMemberId_fkey" FOREIGN KEY ("rhMemberId") REFERENCES "OrganizationUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PhoneDevice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PhoneDevice" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "PhoneDevice"
  USING ("organizationId" = current_setting('app.current_organization_id', true))
  WITH CHECK ("organizationId" = current_setting('app.current_organization_id', true));
