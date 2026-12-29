-- Termo de Compromisso e Responsabilidade (celulares/tablets): aceite por usuário.
-- Aditiva: colunas novas com default, sem tocar nos dados existentes.
ALTER TABLE "User" ADD COLUMN "acceptedTerm" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN "acceptedTermAt" TIMESTAMP(3);
