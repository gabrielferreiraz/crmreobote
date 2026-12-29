-- Horário marcado de cada envio de campanha. Só acrescenta uma coluna opcional.
ALTER TABLE "CampaignRecipient" ADD COLUMN "plannedAt" TIMESTAMP(3);

-- Intervalo calculado pelo sistema (distribui cada dia na janela).
ALTER TABLE "Campaign" ADD COLUMN "autoInterval" BOOLEAN NOT NULL DEFAULT false;
