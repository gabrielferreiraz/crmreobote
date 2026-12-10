import { HandHeart } from "lucide-react";

/**
 * Atalho do cabeçalho para o painel de boas-vindas (link público, sem login).
 * O endereço vem da variável de ambiente PAINEL_BOAS_VINDAS_URL, lida no
 * servidor (ver layout.tsx) — trocar o link é só mudar o env, sem mexer no código.
 * Aba nova, como o Painel de Nichos ao lado: o CRM continua aberto atrás.
 */
export function PainelBoasVindasButton({ href, compact = false }: { href: string; compact?: boolean }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="btn-secondary btn-sm shrink-0"
      aria-label={compact ? "Painel de boas-vindas" : undefined}
      title="Painel de boas-vindas"
    >
      <HandHeart className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
      {!compact && "Boas-vindas"}
    </a>
  );
}
