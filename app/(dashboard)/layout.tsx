import { auth, signOut } from "@/lib/auth";
import { CrmLogo } from "@/components/crm-logo";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import Link from "next/link";
import { Calculator, GraduationCap } from "lucide-react";
import { resolveAvatarUrl } from "@/lib/r2";
import { getCurrentMembership } from "@/lib/current-membership";
import { publicCardUrlFromHeaders } from "@/lib/digital-cards/public-url";
import { getAcademyBaseUrl } from "@/lib/academy-oauth";
import { TopNavLinks } from "./top-nav-links";
import { AdaptiveHeaderRow } from "./adaptive-header-row";
import { AppMain } from "./app-main";
import { NotificationBell, NotificationBellProvider } from "@/components/notification-bell";
import { CommandPalette, CommandPaletteProvider } from "@/components/command-palette";
import { UserMenu } from "@/components/user-menu";
import { MobileHeader } from "./mobile-header";
import { MobileNav } from "./mobile-nav";
import { InstallPwaPrompt } from "@/components/install-pwa-prompt";
import { PresenceHeartbeat } from "@/components/presence-heartbeat";
import { PushNotificationsPrompt } from "@/components/push-notifications-prompt";
import { CnpjPrompt } from "@/components/cnpj-prompt";
import { UndoProvider } from "@/components/undo-provider";
import { ProductivityTipsHost } from "@/components/productivity-tips-host";
import { HelpCenterProvider } from "@/components/help/help-center";
import { NewDealButton, NewDealProvider } from "./new-deal-provider";
import { PainelNichosButton } from "./painel-nichos-button";
import { AcademyOnboardingGate } from "@/components/academy/academy-onboarding-gate";
import { AcademyShortcutHint } from "@/components/academy/academy-shortcut-hint";
import { isCrmRestrictedByAcademy } from "@/lib/academy-onboarding";
import { canUseSheets } from "@/lib/sheets/access";
import { PushSubscriptionProvider } from "@/lib/use-push-subscription";
import { DashboardShell } from "./dashboard-shell";
import { isRhOnly } from "@/lib/areas";
import { EquipmentTermGate } from "@/components/terms/equipment-term-gate";
import { getTermDevices } from "@/lib/terms/equipment-term-data";
import { brazilDateKey } from "@/lib/timezone";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user) redirect("/login");

  // getCurrentMembership() já reconfere no banco (não confia só no JWT) —
  // uma desativação precisa derrubar sessões já emitidas, não só bloquear
  // logins novos. Memoizada por requisição (React cache()), então as
  // páginas/componentes que chamam requireSession/requireRole/
  // getCurrentUserArea logo em seguida reaproveitam esta mesma consulta em
  // vez de repeti-la (ver lib/current-membership.ts).
  const membership = await getCurrentMembership();
  if (!membership?.active) redirect("/api/auth/deactivated");

  const photoUrlPromise = resolveAvatarUrl(membership.photoKey);
  // "isAdministrativo" aqui = retaguarda (qualquer área que não vende); cada área tem o menu próprio (ver top-nav-links.tsx).
  const isAdministrativo = membership.area !== "VENDAS";
  // Painel de Nichos: só pra quem lidera gente (Supervisor/Gerente) ou Dono
  // — consultor comum (MEMBER) não usa esta ferramenta. Checado de novo no
  // servidor (GET /api/painel-nichos-sso) — este só decide se o BOTÃO aparece.
  const rhOnly = isRhOnly(membership);
  const canUsePainelNichos = membership.role !== "MEMBER" && !rhOnly;
  // Mesma regra de lib/sheets/access.ts (a página e as rotas conferem de novo).
  const showSheets = !rhOnly && canUseSheets(membership);
  const showRegistrations = membership.role === "OWNER" || membership.area === "ADMINISTRATIVO";
  // Comissões: quem cuida delas sempre vê (pra montar o módulo antes de
  // ligar); quem vende, só depois de ligado (Organization.commissionStartDate).
  // Administrativo comum não recebe comissão de venda — não vê.
  const showCommissions =
    !rhOnly &&
    (membership.role === "OWNER" ||
      membership.canManageCommissions ||
      (membership.commissionsActive && !isAdministrativo));
  // ONDE aparece: na fileira de cima só pra quem trabalha com isso todo dia
  // (o Financeiro — marcado em "Cuida das comissões" e não Dono). A fileira
  // já não cabia inteira em notebook com o item a mais; pra consultor e Dono
  // comissão é consulta de vez em quando, então mora no menu da foto
  // (UserMenu), junto de perfil e cartão. No celular segue na folha "Mais".
  const commissionsInTopNav = !rhOnly && membership.canManageCommissions && membership.role !== "OWNER";
  const commissionsMenuLink =
    showCommissions && !commissionsInTopNav
      ? { label: membership.role === "OWNER" || membership.canManageCommissions ? "Comissões" : "Minha comissão" }
      : null;

  // Atalho "Cartão de visita" do menu do usuário (ver components/
  // user-menu.tsx) — pedido explícito: ir DIRETO pra Landing Page pública
  // (nunca a tela de edição) com o QR já se abrindo sozinho. Só monta o
  // link quando existe um cartão ATIVO (senão a página pública mostra
  // "não encontrado") — sem cartão ainda/inativo, o menu cai pro fluxo de
  // configurar primeiro (ver user-menu.tsx).
  //
  // slug/active vêm JUNTO de getCurrentMembership (mesma consulta, um JOIN
  // em FK única) — era uma consulta separada, e como isto roda em TODA
  // navegação do dashboard, era uma ida-e-volta inteira ao Postgres por
  // página só pra montar um href (cada operação do Prisma custa ~4,7
  // idas-e-voltas por causa da transação de RLS — medido).
  const [photoUrl, hdrs] = await Promise.all([photoUrlPromise, headers()]);
  const cardShortcut = membership.cardShortcut;
  const cardShowUrl = cardShortcut?.active ? `${publicCardUrlFromHeaders(cardShortcut.slug, hdrs)}?qr=1` : null;

  // Botão "Treinamento" — link SIMPLES pro próprio `/auth/start` da Academy
  // (ela inicia o fluxo OAuth sozinha a partir daí, ver app/api/academy/
  // authorize/route.ts). Sem ACADEMY_URL configurado, o botão não aparece
  // em vez de apontar pra lugar nenhum.
  const academyStartUrl = getAcademyBaseUrl();
  const academyHref = academyStartUrl ? new URL("/auth/start", academyStartUrl).toString() : null;

  async function handleSignOut() {
    "use server";
    await signOut({ redirectTo: "/login" });
  }

  // Termo de responsabilidade pendente: o servidor NÃO renderiza o dashboard
  // (nem as páginas filhas, nem a trava da Academy — o termo vem primeiro) até o aceite constar no banco — não dá para
  // pular manipulando o frontend. As rotas de API também recusam (requireSession).
  if (!membership.acceptedTerm) {
    const termName = membership.name ?? session.user.name ?? session.user.email ?? "Consultor";
    const [y, mo, d] = brazilDateKey().split("-");
    return (
      <EquipmentTermGate
        name={termName}
        dateLabel={`${d}/${mo}/${y}`}
        devices={await getTermDevices(membership.organizationId, membership.userId)}
        signOutAction={handleSignOut}
      />
    );
  }

  if (isCrmRestrictedByAcademy(membership.role, membership.area, membership.academyOnboardingStatus)) {
    return (
      <AcademyOnboardingGate
        status={membership.academyOnboardingStatus}
        academyHref={academyHref}
        name={session.user.name ?? session.user.email ?? "Consultor"}
        signOutAction={handleSignOut}
      />
    );
  }

  return (
    // h-dvh (altura FIXA), não min-h-dvh — overflow-hidden só corta de
    // verdade quando a caixa tem um teto de altura real. Com min-h-dvh (só
    // um piso, sem teto) a caixa sempre crescia pro tamanho do conteúdo, o
    // overflow-hidden nunca tinha o que cortar, e isso deixava a porta
    // aberta pro <body> (compartilhado com Login/Docs, que PRECISAM crescer
    // e rolar — por isso não dá pra travar ele globalmente) crescer junto e
    // o navegador mostrar a rolagem de verdade da janela inteira, por cima
    // de tudo que já estava certo aqui dentro (ver AppMain.tsx).
    // DashboardShell aplica dashboard-gradient-bg (ver globals.css) nas
    // rotas comuns e o tema preto local da Lista dos 50 somente em
    // /lista-50. A malha segue escopada aqui (não no <body> global) de
    // propósito. relative
    // é o que torna seguro o `position:absolute + z-index:-1` do `::before`
    // dessa classe: nada dentro desta div tem z-index negativo pra furar
    // por baixo, e overflow-hidden (já existia) contém a malha nos cantos.
    <PushSubscriptionProvider>
    <NotificationBellProvider key={session.user.id}>
    <UndoProvider>
    {/* Estado da busca (Cmd+K) montado 1x aqui — os botões <CommandPalette>
        abaixo (desktop cheio/compacto + cabeçalho mobile, este último
        SEMPRE montado, só escondido por CSS — ver mobile-header.tsx) são só
        gatilhos, sem estado próprio. Ver comentário completo em
        components/command-palette.tsx (o bug real que isso corrige: Cmd+K
        abria 2 modais de busca empilhados, um por header). */}
    <CommandPaletteProvider disabled={rhOnly}>
    <NewDealProvider currentUserId={session.user.id} enabled={!isAdministrativo}>
    {/* Central de ajuda (botão flutuante + painel + tour guiado) montada 1x
        aqui, mesmo padrão dos dois providers acima. Precisa do papel e da
        área pra nunca ensinar uma tela que a pessoa não pode abrir — ajuda
        que ensina e depois dá 403 é pior que não ter ajuda. Os `data-help`
        espalhados no cabeçalho abaixo são as âncoras que o tour destaca
        (ver lib/help/tours.ts). */}
    <HelpCenterProvider role={membership.role} isAdministrativo={isAdministrativo} academyHref={academyHref}>
    <DashboardShell>
      <MobileHeader
        photoUrl={photoUrl}
        name={session.user.name ?? session.user.email ?? "?"}
        email={session.user.email ?? ""}
        signOutAction={handleSignOut}
        cardShowUrl={cardShowUrl}
        hideSearch={rhOnly}
      />

      <header className="surface-glass relative z-30 hidden h-14 shrink-0 items-center gap-6 border-x-0 border-t-0 px-6 lg:flex">
        <Link href="/" className="flex shrink-0 items-center gap-2">
          <CrmLogo size={28} />
          <span className="text-[15px] font-semibold tracking-tight text-neutral-900 dark:text-neutral-100">Amplitude</span>
        </Link>

        <AdaptiveHeaderRow
          nav={<TopNavLinks rhOnly={rhOnly} area={membership.area} isAdministrativo={isAdministrativo} showCommissions={commissionsInTopNav} showSheets={showSheets} showRegistrations={showRegistrations} showLista50={membership.lista50Enabled} />}
          fullActions={
            <>
              {!rhOnly && <CommandPalette />}
              {!isAdministrativo && (
                <NewDealButton />
              )}
              {canUsePainelNichos && <PainelNichosButton />}
            </>
          }
          compactActions={
            <>
              {!rhOnly && <CommandPalette compact />}
              {!isAdministrativo && (
                <NewDealButton compact />
              )}
              {canUsePainelNichos && <PainelNichosButton compact />}
            </>
          }
          fixedActions={
            <>
              {!isAdministrativo && (
                <>
                  <a
                    href="/api/simulador-sso"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-secondary btn-sm group overflow-hidden transition-all duration-300"
                    title="Simulador do método 3A"
                  >
                    <span className="relative shrink-0">
                      <Calculator className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                      {/* "3A" — pedido explícito: identificar que este é o
                          simulador do método 3A, não uma calculadora genérica.
                          Badge no canto do ícone (não um rótulo próprio) pra
                          não brigar com "Simulador", que já aparece no hover. */}
                      <span className="absolute -top-1.5 -right-2 rounded-sm bg-brand px-[3px] py-px text-[8px] leading-none font-bold tracking-tight text-white">
                        3A
                      </span>
                    </span>
                    <span className="max-w-0 overflow-hidden opacity-0 whitespace-nowrap transition-all duration-300 ease-in-out group-hover:ml-1 group-hover:max-w-xs group-hover:opacity-100">
                      Simulador
                    </span>
                  </a>
                  {academyHref && (
                    <a
                      href={academyHref}
                      data-help="academy"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-secondary btn-sm group overflow-hidden transition-all duration-300"
                      title="Treinamento"
                    >
                      <GraduationCap className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                      <span className="max-w-0 overflow-hidden opacity-0 whitespace-nowrap transition-all duration-300 ease-in-out group-hover:ml-1 group-hover:max-w-xs group-hover:opacity-100">
                        Treinamento
                      </span>
                    </a>
                  )}
                </>
              )}
              <NotificationBell />
              <UserMenu
                name={session.user.name ?? session.user.email ?? "?"}
                email={session.user.email ?? ""}
                photoUrl={photoUrl}
                signOutAction={handleSignOut}
                cardShowUrl={cardShowUrl}
                commissionsLink={commissionsMenuLink}
              />
            </>
          }
        />
      </header>

      <AppMain rhOnly={rhOnly}>{children}</AppMain>

      <MobileNav rhOnly={rhOnly} signOutAction={handleSignOut} area={membership.area} isAdministrativo={isAdministrativo} academyHref={academyHref} showCommissions={showCommissions} showSheets={showSheets} showRegistrations={showRegistrations} />
      <InstallPwaPrompt />
      <PresenceHeartbeat />
      <PushNotificationsPrompt />
      {/* Aviso de cadastro de CNPJ (nome da empresa no Ranking da TV): só pros
          quem vende (área Vendas). Dono e a retaguarda (Administrativo,
          Financeiro, Pós-contemplação) não aparecem no ranking. */}
      {membership.role !== "OWNER" && membership.area === "VENDAS" && <CnpjPrompt />}
      {!rhOnly && <ProductivityTipsHost />}
      {membership.academyOnboardingStatus === "CRM_UNLOCKED" && !membership.academyShortcutHintSeenAt && (
        <AcademyShortcutHint />
      )}
    </DashboardShell>
    </HelpCenterProvider>
    </NewDealProvider>
    </CommandPaletteProvider>
    </UndoProvider>
    </NotificationBellProvider>
    </PushSubscriptionProvider>
  );
}
