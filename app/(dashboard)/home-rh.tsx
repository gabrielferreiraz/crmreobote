import Link from "next/link";
import { BarChart3, ChevronRight, Smartphone, Users } from "lucide-react";

const SHORTCUTS = [
  { href: "/celulares", icon: Smartphone, title: "Celulares e Tablets", description: "Estoque dos aparelhos da empresa." },
  { href: "/relatorios", icon: BarChart3, title: "Relatórios", description: "Visão geral dos aparelhos." },
  { href: "/configuracoes/usuarios", icon: Users, title: "Usuários", description: "Consultar os colaboradores." },
];

export function HomeRh({ firstName }: { firstName: string }) {
  return (
    <div className="space-y-6 lg:space-y-8">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-100 lg:text-2xl">Painel de Recursos Humanos</h1>
        <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">{firstName ? `Olá, ${firstName}.` : "Olá."}</p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:gap-4">
        {SHORTCUTS.map((s) => (
          <Link key={s.href} href={s.href} className="card flex items-center gap-3 p-4 transition-shadow hover:shadow-md">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-brand-light">
              <s.icon className="h-5 w-5 text-brand" strokeWidth={2} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-neutral-900 dark:text-neutral-100">{s.title}</span>
              <span className="block text-sm text-neutral-500 dark:text-neutral-400">{s.description}</span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-neutral-400" strokeWidth={2} />
          </Link>
        ))}
      </div>
    </div>
  );
}
