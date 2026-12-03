-- Dias úteis ajustáveis por consultor no Funil de Expectativa (férias
-- individuais ou da empresa inteira) — aditiva, coluna opcional, nenhuma
-- linha existente precisa de backfill (null = continua usando o calendário
-- normal, igual já era antes desta coluna existir).
ALTER TABLE "ConsultantFunnelGoal" ADD COLUMN     "businessDaysOverride" INTEGER;
