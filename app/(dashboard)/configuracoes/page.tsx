import Link from "next/link";
import { Mail, ChevronRight, DatabaseBackup } from "lucide-react";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { requireProcessAccess } from "@/lib/processes/access";
import { getCurrentMembership } from "@/lib/current-membership";
import { isRhOnly } from "@/lib/areas";
import { canManageShareGroups } from "@/lib/share-groups";
import { TestEmailButton } from "./test-email-button";
import { ConfigSearch, type ConfigSection } from "./config-search";

export default async function ConfiguracoesPage() {
  const session = await auth();
  const organizationId = session!.user.organizationId!;
  const membership = await getCurrentMembership();
  const rhOnly = membership ? isRhOnly(membership) : false;
  const isManager = !rhOnly && ["OWNER", "MANAGER"].includes(session!.user.role ?? "");

  // As duas não dependem uma da outra (organizationId já vem da sessão) —
  // rodavam em sequência sem motivo técnico, mesmo padrão já corrigido no
  // detalhe de Negócio (ver auditoria de performance).
  const [organization, processAccess] = await Promise.all([
    prisma.organization.findUnique({ where: { id: organizationId } }),
    requireProcessAccess(),
  ]);
  const isOwner = session!.user.role === "OWNER";
  const canManageProcesses = processAccess.ok && processAccess.isAdmin;
  // Supervisor também entra no item "Equipes" (diferente do resto de
  // "Espaço de trabalho", restrito a Dono/Gerente) — precisa alcançar o
  // compartilhamento entre consultores (agora dentro de Equipes, ver
  // configuracoes/equipes/page.tsx) pra própria equipe.
  const canManageSharing = !rhOnly && canManageShareGroups(session!.user.role);

  // Dados puros (sem JSX) — o componente de busca (config-search.tsx)
  // precisa de uma lista plana pra filtrar por termo, incluindo `keywords`
  // (sinônimos/termos relacionados que a pessoa pode digitar sem bater
  // exatamente no título/descrição — ver comentário lá sobre a busca
  // "inteligente"). Cada Section só existe se tiver pelo menos 1 item
  // (papel do usuário já filtrou o resto antes de chegar aqui).
  const sections: ConfigSection[] = [
    {
      title: "Conta",
      description: "Seu perfil, notificações e automações pessoais",
      icon: "UserCircle",
      items: [
        {
          href: "/configuracoes/perfil",
          icon: "UserCircle",
          title: "Perfil e preferências",
          description: "Foto, notificações push e conexão do WhatsApp.",
          keywords: ["foto", "avatar", "notificação", "push", "whatsapp", "senha", "perfil"],
        },
        {
          href: "/configuracoes/meu-cartao",
          icon: "CreditCard",
          title: "Cartão Digital",
          description: "Seu cartão de visita — QR Code, link público e estatísticas.",
          keywords: ["cartão", "cartao digital", "qr code", "qrcode", "vcard", "visita", "apresentação"],
        },
        // Sub-item da própria "Perfil e preferências" (mesmo href, com
        // âncora direto pra seção — ver id="whatsapp" em
        // configuracoes/perfil/page.tsx) — só aparece buscando, com
        // "Perfil e preferências" como legenda acima (ver config-search.tsx).
        {
          href: "/configuracoes/perfil#whatsapp",
          icon: "MessageCircle",
          title: "Conectar WhatsApp",
          description: "QR Code ou WhatsApp Oficial (Meta) — o número que envia/recebe mensagem pelo CRM.",
          keywords: ["whatsapp", "instância", "instancia", "conectar", "qr code", "número", "conexão"],
          hiddenUnlessMatched: true,
          parentLabel: "Perfil e preferências",
        },
        {
          href: "/automacoes",
          icon: "Zap",
          title: "Automações",
          description: "Regras que disparam ação sozinhas nos seus negócios (tarefa, e-mail, WhatsApp, push).",
          keywords: ["automação", "regra", "gatilho", "trigger", "ação automática"],
        },
        {
          href: "/configuracoes/desfazer",
          icon: "Undo2",
          title: "Desfazer ações",
          description: "Histórico do Ctrl+Z — exclusões, edições e movimentações recentes, com botão de desfazer.",
          keywords: ["desfazer", "undo", "ctrl+z", "histórico", "restaurar", "excluir"],
        },
      ],
    },
    {
      title: "Espaço de trabalho",
      description: "Times, pipeline e dados do negócio",
      icon: "Building2",
      items: [
        ...(isManager || rhOnly
          ? [
              {
                href: "/configuracoes/usuarios",
                icon: "Users",
                title: "Usuários",
                description: "Gerenciar time e permissões.",
                keywords: ["usuário", "membro", "permissão", "acesso", "desativar", "papel", "cargo de usuário"],
              },
            ]
          : []),
        ...(isManager || canManageSharing
          ? [
              {
                href: "/configuracoes/equipes",
                icon: "UsersRound",
                title: "Equipes",
                description: "Agrupar vendedores sob um supervisor e configurar compartilhamento entre consultores.",
                keywords: [
                  "equipe",
                  "time",
                  "squad",
                  "supervisor",
                  "gerente",
                  "compartilhar",
                  "compartilhamento",
                  "compartilhado",
                  "agenda compartilhada",
                  "negócio compartilhado",
                  "marketing digital",
                  "setor",
                  "grupo",
                ],
              },
            ]
          : []),
        ...(isManager
          ? [
              {
                href: "/configuracoes/pipeline",
                icon: "Kanban",
                title: "Pipeline",
                description: "Etapas, cores e regras do funil.",
                keywords: ["funil", "etapa", "kanban", "estágio", "cor", "fase"],
              },
              {
                href: "/configuracoes/motivos-perda",
                icon: "XCircle",
                title: "Motivos de perda",
                description: "Usados ao marcar um negócio como perdido.",
                keywords: ["perda", "perdido", "motivo", "razão"],
              },
              {
                href: "/configuracoes/origens",
                icon: "Tag",
                title: "Origens",
                description: "De onde vêm os leads (Facebook, Indicação...).",
                keywords: ["origem", "fonte", "canal", "facebook", "instagram", "anúncio", "lead", "tráfego pago"],
              },
              {
                href: "/configuracoes/tipos-de-credito",
                icon: "CreditCard",
                title: "Tipos de crédito",
                description: "Imóvel, veículo e outras categorias do negócio.",
                keywords: ["crédito", "imóvel", "veículo", "consórcio", "categoria"],
              },
              {
                href: "/configuracoes/cargos",
                icon: "Briefcase",
                title: "Cargos",
                description: "Profissão/ocupação usada no cadastro de clientes.",
                keywords: ["cargo", "profissão", "ocupação", "cliente"],
              },
              {
                href: "/configuracoes/campos-personalizados",
                icon: "SlidersHorizontal",
                title: "Campos personalizados",
                description: "Adicione campos a clientes e negócios.",
                keywords: ["campo", "customizado", "personalizado", "extra", "adicional"],
              },
              {
                href: "/configuracoes/horario-atendimento",
                icon: "Clock",
                title: "Horário de atendimento",
                description: "Janela usada pela automação de mensagem recebida (ex.: responder só fora do expediente).",
                keywords: ["horário", "atendimento", "expediente", "feriado", "business hours", "automação", "mensagem recebida"],
              },
              ...(canManageProcesses
                ? [
                    {
                      href: "/configuracoes/processos",
                      icon: "ClipboardList",
                      title: "Processos (pós-venda)",
                      description: "Etapas do Kanban administrativo de pós-venda.",
                      keywords: ["processo", "pós-venda", "kanban administrativo", "contemplação"],
                    },
                  ]
                : []),
              {
                href: "/configuracoes/tv",
                icon: "Monitor",
                title: "TV Dashboard",
                description: "Configure o painel que é exibido nas televisões.",
                keywords: ["tv", "televisão", "painel", "dashboard", "monitor"],
              },
              // Só o Dono edita (PUT /api/organization/proposal-template é
              // OWNER-only): é texto institucional que sai impresso com o nome
              // da empresa, não configuração operacional de gerente.
              ...(isOwner
                ? [
                    {
                      href: "/configuracoes/proposta",
                      icon: "FileText",
                      title: "Modelo de proposta",
                      description: "Texto padrão da descrição que já vem preenchido em toda proposta nova.",
                      keywords: ["proposta", "descrição", "modelo", "texto padrão", "pdf", "cliente", "condições", "observações"],
                    },
                    {
                      href: "/configuracoes/lista-50",
                      icon: "ListOrdered",
                      title: "Lista dos 50",
                      description: "Liga/desliga a campanha sazonal Novembro Black pra toda a organização.",
                      keywords: ["lista dos 50", "novembro black", "campanha", "sazonal", "black november", "ligar", "desligar"],
                    },
                  ]
                : []),
            ]
          : []),
      ],
    },
    {
      title: "Integrações",
      description: "Conecte serviços externos ao CRM",
      icon: "Plug",
      items: [
        {
          href: "/configuracoes/perfil",
          icon: "Mail",
          title: "Google Agenda",
          description: "Conecte sua conta pra ver seus eventos na Agenda do CRM e receber videochamadas marcadas pela landing page.",
          keywords: ["agenda", "calendário", "google", "videochamada", "evento", "sincronizar"],
        },
        ...(isManager
          ? [
              {
                href: "/configuracoes/integracoes",
                icon: "Plug",
                title: "API e webhooks",
                description: "Chaves de API pra ingestão externa e webhooks de saída (negócio ganho/perdido, contato criado).",
                keywords: ["api", "webhook", "chave", "integração", "token", "zapier", "make", "n8n"],
              },
            ]
          : []),
      ],
    },
    ...(isOwner
      ? [
          {
            title: "Segurança",
            description: "Auditoria e monitoramento do sistema",
            icon: "ShieldAlert",
            items: [
              {
                href: "/configuracoes/auditoria",
                icon: "ShieldAlert",
                title: "Auditoria",
                description: "Login, chaves de API, gestão de membros e conexões externas — quem fez o quê e de onde.",
                keywords: ["log", "histórico", "segurança", "quem fez", "auditoria"],
              },
              {
                href: "/configuracoes/backups",
                icon: "DatabaseBackup",
                title: "Backup de mensagens",
                description: "Histórico de WhatsApp de cada consultor guardado na nuvem — leia e exporte em Excel, CSV ou texto.",
                keywords: ["backup", "mensagens", "whatsapp", "histórico", "conversas", "exportar", "consultor", "nuvem", "baixar", "desativado"],
              },
              {
                href: "/configuracoes/uso",
                icon: "BarChart3",
                title: "Uso do Amplitude",
                description: "Quais recursos a equipe mais usa (e quais ninguém abre) — pra saber onde vale investir.",
                keywords: ["uso", "cliques", "recursos", "adoção", "telemetria", "mais usado", "métricas"],
              },
              {
                href: "/configuracoes/saude-do-sistema",
                icon: "HeartPulse",
                title: "Saúde do sistema",
                description: "Última execução de cada cron (automações, campanhas, backup, webhooks) e falhas recentes.",
                keywords: ["erro", "falha", "cron", "backup", "automação", "webhook", "monitoramento", "status", "quebrou"],
              },
              {
                href: "/configuracoes/notificacoes-email",
                icon: "Mail",
                title: "Alertas por e-mail",
                description: "Escolha o que o CRM manda por e-mail: WhatsApp conectado/desconectado, senha alterada.",
                keywords: ["e-mail", "email", "notificação", "alerta", "whatsapp", "senha", "desconexão", "conexão", "aviso"],
              },
            ],
          },
        ]
      : []),
  ]
    // RH: sem Automações (são regras de negócios de venda, tela oculta para ele).
    .map((section) => ({ ...section, items: section.items.filter((item) => !(rhOnly && item.href === "/automacoes")) }))
    .filter((section) => section.items.length > 0);

  return (
    // max-w-5xl (não mais 3xl) — as duas colunas do mosaico (ver
    // config-search.tsx) precisam de espaço de sobra pra não ficarem
    // apertadas; 3xl (768px) mal cabia uma coluna confortável, virava 2
    // colunas espremidas demais pra ler como o Windows Settings pedido.
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">Configurações</h1>
        <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">
          Ajuste o {organization?.name ?? "CRM"} ao jeito do seu time
        </p>
      </div>

      {/* Atalho direto (só Dono): o backup de mensagens também está em Segurança, mas é o que mais se procura. */}
      {isOwner && (
        <Link
          href="/configuracoes/backups"
          className="card group flex items-center gap-4 p-4 transition-shadow hover:shadow-md"
        >
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-brand shadow-sm shadow-brand/30">
            <DatabaseBackup className="h-5 w-5 text-white" strokeWidth={2} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Backup de mensagens</p>
            <p className="truncate text-sm text-neutral-500 dark:text-neutral-400">
              Veja e exporte o histórico de WhatsApp de cada consultor, inclusive de quem já saiu.
            </p>
          </div>
          <ChevronRight
            className="h-5 w-5 shrink-0 text-neutral-300 transition-transform group-hover:translate-x-0.5 group-hover:text-brand dark:text-neutral-600"
            strokeWidth={2}
          />
        </Link>
      )}

      <ConfigSearch sections={sections} />

      {!isManager && !canManageSharing && !rhOnly && (
        <p className="text-sm text-neutral-500 dark:text-neutral-400">
          Apenas donos e gerentes podem alterar configurações do time.
        </p>
      )}

      {/* Mesmo card auto-contido (ícone + título no topo) que cada seção de
          ConfigSearch usa — antes era um rótulo solto acima de um card
          separado, um estilo diferente do resto da página; agora fala a
          mesma língua visual do mosaico acima, mesmo ficando de fora do
          grid de colunas (não é filtrável pela busca, não faz sentido
          embaralhar posição junto com o resto ao digitar). */}
      {isOwner && (
        <div className="card max-w-md overflow-hidden p-0">
          <div className="flex items-center gap-3 bg-brand-light/40 p-4 dark:bg-white/[0.04]">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-brand shadow-sm shadow-brand/30">
              <Mail className="h-5 w-5 text-white" strokeWidth={2} />
            </div>
            <h2 className="text-base font-bold text-neutral-900 dark:text-neutral-100">Alertas por e-mail</h2>
          </div>
          <TestEmailButton />
          {/* Link pro controle novo (pedido explícito: "escolher o que
              enviar e o que não enviar") — mora numa página própria (ver
              configuracoes/notificacoes-email/) por ter conteúdo demais pra
              caber neste card pequeno, mas o card do teste de SMTP é o lugar
              mais óbvio pra achar isto, então aponta pra lá também, além de
              já aparecer na busca geral (ConfigSearch) como item próprio. */}
          <Link
            href="/configuracoes/notificacoes-email"
            className="flex items-center justify-between gap-2 border-t border-neutral-100 px-4 py-3 text-sm font-medium text-neutral-600 transition-colors hover:bg-neutral-50 dark:border-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-800/60"
          >
            Escolher quais alertas enviar
            <ChevronRight className="h-4 w-4 text-neutral-400" strokeWidth={2} />
          </Link>
        </div>
      )}
    </div>
  );
}
