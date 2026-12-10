/**
 * Áreas de atuação (OrganizationUser.area) — como a corretora trabalha:
 *  - VENDAS: prospecta, vende a carta de crédito e fecha o Ganho.
 *  - ADMINISTRATIVO: cadastra a cota na administradora (dados + documentos).
 *  - FINANCEIRO: confere o pagamento das parcelas e cuida das comissões.
 *  - POS_CONTEMPLACAO: cuida dos processos depois que o cliente é contemplado.
 *  - RECURSOS_HUMANOS: controla celulares e tablets da equipe.
 * Tudo que não é VENDAS é "retaguarda": não usa o pipeline de vendas.
 */

export type AreaValue = "VENDAS" | "ADMINISTRATIVO" | "FINANCEIRO" | "POS_CONTEMPLACAO" | "RECURSOS_HUMANOS";

export const AREA_OPTIONS: { value: AreaValue; label: string; hint: string }[] = [
  { value: "VENDAS", label: "Vendas", hint: "Prospecta e vende" },
  { value: "ADMINISTRATIVO", label: "Administrativo", hint: "Cadastra a cota e pede documentos" },
  { value: "FINANCEIRO", label: "Financeiro", hint: "Parcelas e comissões" },
  { value: "POS_CONTEMPLACAO", label: "Pós-contemplação", hint: "Processos do cliente contemplado" },
  { value: "RECURSOS_HUMANOS", label: "Recursos Humanos", hint: "Celulares e tablets da equipe" },
];

export const AREA_LABELS: Record<AreaValue, string> = {
  VENDAS: "Vendas",
  ADMINISTRATIVO: "Administrativo",
  FINANCEIRO: "Financeiro",
  POS_CONTEMPLACAO: "Pós-contemplação",
  RECURSOS_HUMANOS: "Recursos Humanos",
};

export function isValidArea(v: unknown): v is AreaValue {
  return AREA_OPTIONS.some((o) => o.value === v);
}

/** Retaguarda = qualquer área que não vende. */
export function isBackOfficeArea(area: string | null | undefined): boolean {
  return area != null && area !== "VENDAS";
}

/** Login restrito do RH: só Início, Relatórios, Celulares e Tablets e parte de Configurações. Dono nunca é restringido. */
export function isRhOnly(membership: { role: string; area: string }): boolean {
  return membership.area === "RECURSOS_HUMANOS" && membership.role !== "OWNER";
}

const RH_PATHS = ["/", "/relatorios", "/celulares", "/configuracoes", "/configuracoes/usuarios", "/configuracoes/perfil", "/configuracoes/meu-cartao", "/configuracoes/desfazer"];

export function isRhAllowedPath(pathname: string): boolean {
  return RH_PATHS.includes(pathname);
}
