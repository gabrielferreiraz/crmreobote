-- Liga/desliga por pessoa: trata um MEMBER como SUPERVISOR da própria equipe
-- só dentro do Painel Nichos (app separado). Aditiva, default false — não
-- muda nada do comportamento atual.
ALTER TABLE "OrganizationUser" ADD COLUMN     "panelNichosSupervisorAccess" BOOLEAN NOT NULL DEFAULT false;
