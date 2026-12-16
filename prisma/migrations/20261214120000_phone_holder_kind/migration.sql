-- Separa colaboradores (consultores) de funcionários nos aparelhos. Aditiva: coluna nova com padrão.

CREATE TYPE "PhoneHolderKind" AS ENUM ('COLABORADOR', 'FUNCIONARIO');

ALTER TABLE "PhoneDevice" ADD COLUMN "holderKind" "PhoneHolderKind" NOT NULL DEFAULT 'COLABORADOR';
