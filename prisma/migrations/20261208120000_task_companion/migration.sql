-- Acompanhante de Visita/Videochamada (pedido do usuário, 12/2026): o
-- consultor convida o supervisor da equipe dele ou outro consultor da mesma
-- equipe pra ir junto. Só aditiva — uma coluna nullable numa tabela que já
-- tem tenant_isolation (ver 20260708125234_enable_row_level_security), sem
-- mudar nada existente.

ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "companionId" TEXT;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_companionId_fkey" FOREIGN KEY ("companionId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Task_organizationId_companionId_dueAt_idx" ON "Task"("organizationId", "companionId", "dueAt");
