import { getTvConfig } from "@/lib/tv-dashboard";
import { requireSession } from "@/lib/require-session";
import { getCurrentMembership } from "@/lib/current-membership";
import { prisma } from "@/lib/prisma";
import { runWithTenant } from "@/lib/tenant-context";
import { redirect } from "next/navigation";
import { TvConfigForm } from "./tv-config-form";
import { TvDisplayLinkManager } from "./tv-display-link-manager";
import { TvBirthdaySection } from "./tv-birthday-section";
import { getBrazilParts } from "@/lib/timezone";

export default async function TvConfigPage() {
  const { organizationId } = await requireSession();
  if (!organizationId) {
    redirect("/login");
  }

  // Link público (ver tv-display-link-manager.tsx) só aparece pra
  // OWNER/MANAGER — mesmo nível de acesso que /api/tv-display-link já exige
  // pra gerar/revogar; esconder a seção pra quem não pode usá-la evita um
  // "Sem permissão" só de olhar a própria tela de configuração.
  const membership = await getCurrentMembership();
  const canManageDisplayLink = membership?.role === "OWNER" || membership?.role === "MANAGER";
  // A configuração inteira é só de Dono/Gerente (saveTvConfig e /api/tv/ads
  // exigem isso) — o item já nem aparece em Configurações pros demais; quem
  // abrir pelo endereço volta pra lá em vez de ver um formulário que não salva.
  if (!canManageDisplayLink) redirect("/configuracoes");

  // getTvConfig já abre o próprio runWithTenant por dentro — as duas não
  // dependem uma da outra, então não precisam esperar em fila.
  //
  // PipelineStage tem RLS forçada (via join com Pipeline.organizationId) —
  // sem runWithTenant aqui, a policy nunca via app.current_organization_id
  // definido e devolvia zero etapas em silêncio ("Nenhuma etapa encontrada"
  // mesmo com etapas de verdade cadastradas).
  //
  // Traz o nome do funil junto e ordena por ele primeiro — organização com
  // mais de um funil tem etapa de mesmo nome repetida em cada um (ex.:
  // "Prospecção" em 5 funis diferentes); sem o nome do funil pra agrupar,
  // a lista de seleção fica ambígua (qual "Prospecção" é qual?).
  const [config, stagesRaw, displayLink, rankingLink, activeMembers] = await Promise.all([
    getTvConfig(organizationId),
    runWithTenant(organizationId, () =>
      prisma.pipelineStage.findMany({
        where: {
          pipeline: {
            organizationId,
          }
        },
        select: { id: true, name: true, pipeline: { select: { name: true } } },
        orderBy: [{ pipeline: { order: "asc" } }, { order: "asc" }],
      }),
    ),
    // Um link ATIVO por tipo (TV principal e Ranking do mês) — códigos
    // separados, ver TvDisplayLinkKind no schema.
    canManageDisplayLink
      ? runWithTenant(organizationId, () =>
          prisma.tvDisplayLink.findFirst({
            where: { organizationId, kind: "DASHBOARD", revokedAt: null },
            orderBy: { createdAt: "desc" },
            include: { createdBy: { select: { name: true } } },
          }),
        )
      : Promise.resolve(null),
    canManageDisplayLink
      ? runWithTenant(organizationId, () =>
          prisma.tvDisplayLink.findFirst({
            where: { organizationId, kind: "RANKING", revokedAt: null },
            orderBy: { createdAt: "desc" },
            include: { createdBy: { select: { name: true } } },
          }),
        )
      : Promise.resolve(null),
    // Aniversário na TV (ver tv-birthday-section.tsx) — só quem está ativo.
    runWithTenant(organizationId, () =>
      prisma.organizationUser.findMany({
        where: { organizationId, active: true },
        select: { user: { select: { id: true, name: true, birthDate: true } } },
      }),
    ),
  ]);
  // birthDate é @db.Date (dia civil, meia-noite UTC) — lido pelos getters UTC,
  // mesmo cuidado de lib/tv-dashboard.ts.
  const birthdayMembers = activeMembers.map(({ user }) => ({
    id: user.id,
    name: user.name,
    birthDay: user.birthDate ? user.birthDate.getUTCDate() : null,
    birthMonth: user.birthDate ? user.birthDate.getUTCMonth() + 1 : null,
  }));
  const todayParts = getBrazilParts(new Date());
  const stages = stagesRaw.map((s) => ({ id: s.id, name: s.name, pipelineName: s.pipeline.name }));

  return (
    <div className="space-y-8">
      <TvConfigForm
        initialAdsUrls={config.adsUrls}
        initialVisibleWidgets={config.visibleWidgets}
        initialSelectedStageIds={config.selectedStageIds}
        initialShowMonthlyRankingOnTv={config.showMonthlyRankingOnTv}
        allStages={stages}
      />
      <TvBirthdaySection
        initial={config.birthdaySlide}
        members={birthdayMembers}
        todayDay={todayParts.day}
        todayMonth={todayParts.month + 1}
      />
      {canManageDisplayLink && (
        <TvDisplayLinkManager
          kind="DASHBOARD"
          initialLink={
            displayLink && {
              id: displayLink.id,
              tokenPrefix: displayLink.tokenPrefix,
              createdByName: displayLink.createdBy.name,
              lastUsedAt: displayLink.lastUsedAt?.toISOString() ?? null,
              createdAt: displayLink.createdAt.toISOString(),
            }
          }
        />
      )}
      {canManageDisplayLink && (
        <TvDisplayLinkManager
          kind="RANKING"
          initialLink={
            rankingLink && {
              id: rankingLink.id,
              tokenPrefix: rankingLink.tokenPrefix,
              createdByName: rankingLink.createdBy.name,
              lastUsedAt: rankingLink.lastUsedAt?.toISOString() ?? null,
              createdAt: rankingLink.createdAt.toISOString(),
            }
          }
        />
      )}
    </div>
  );
}
