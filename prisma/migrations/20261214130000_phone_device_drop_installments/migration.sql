-- Parcelas de aparelho deixaram de ser controladas no CRM. Remove as 3 colunas.

ALTER TABLE "PhoneDevice"
  DROP COLUMN "installmentCount",
  DROP COLUMN "installmentValue",
  DROP COLUMN "installmentsPaid";
