import type { LucideIcon } from "lucide-react";

/**
 * Cartão de seção padrão do CRM: cabeçalho (ícone + título + contagem + ação opcional)
 * e o conteúdo logo abaixo. Use em vez de repetir o HTML do cartão em cada tela.
 *
 *   <SectionCard icon={Tablet} title="Tablets" count={23} action={<button …/>}>
 *     …tabela ou lista…
 *   </SectionCard>
 */
export function SectionCard({
  icon: Icon,
  title,
  description,
  count,
  action,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description?: string;
  /** Número (ou "3 de 23") mostrado ao lado do título. */
  count?: number | string;
  /** Botão/controle alinhado à direita do cabeçalho. */
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="card overflow-hidden p-0">
      <header className="flex items-center justify-between gap-3 border-b border-neutral-100 p-4 dark:border-neutral-800">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-light">
            <Icon className="h-4 w-4 text-brand" strokeWidth={2} />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">{title}</h2>
              {count !== undefined && (
                <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs text-neutral-500 dark:bg-neutral-800 dark:text-neutral-400">{count}</span>
              )}
            </div>
            {description && <p className="text-xs text-neutral-500 dark:text-neutral-400">{description}</p>}
          </div>
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}
