import { prisma } from "@/lib/prisma";
import { processScopeWhere, type requireProcessAccess } from "@/lib/processes/access";
import { getContactsWithUnreadWhatsApp } from "@/lib/processes/whatsapp-signals";
import { isStale } from "@/lib/stale";
import { brazilDateStringToUTC, brazilEndOfDayUTC, getBrazilParts } from "@/lib/timezone";
import { defaultTrendWindow, buildMonthlyBuckets, findBucket } from "@/lib/reports/trend";
import { summarizeDurations as stats } from "@/lib/reports/stats";
import { normalizeDateKeyRange } from "@/lib/date-ranges";

type ProcessAccess = Extract<Awaited<ReturnType<typeof requireProcessAccess>>, { ok: true }>;

/** Números do relatório do Administrativo (tela e exportação). Chamar dentro de runWithTenant. */
export async function getAdminReportData(
  access: ProcessAccess,
  { from, to, who, pipelineId }: { from?: string; to?: string; who?: string; pipelineId?: string },
) {
  const scopeWhere = processScopeWhere(access);
  // Filtro "responsável" só estreita o que o escopo já permite — nunca
  // deixa alguém sem `isAdmin` escolher outro dono via URL e ver processo
  // que não é dele (mesmo risco de BOLA já resolvido no comercial).
  // whoParam vem no formato "owner:<id>" (mesmo componente TeamOwnerFilter
  // do relatório comercial, sem opção de equipe aqui).
  const filterOwnerId = access.isAdmin && who?.startsWith("owner:") ? who.slice(6) : undefined;
  const ownerFilter = {
    ...scopeWhere,
    ...(filterOwnerId ? { ownerId: filterOwnerId } : {}),
    ...(pipelineId ? { pipelineId } : {}),
  };
  // ProcessStageHistory e ProcessRequest não têm ownerId próprio (não são
  // "do consultor" diretamente) — escopa pela relação com Process, mesma
  // regra de admin-vê-tudo/consultor-só-o-seu de processScopeWhere.
  const relatedProcessFilter = { process: ownerFilter };

  // fromParam/toParam são dias civis de Brasília (mesma UI/convenção do
  // relatório comercial) — servidor roda em UTC, então usa os mesmos
  // helpers Brasília-aware pra não deslocar o filtro em 3h.
  const selectedRange = normalizeDateKeyRange(from, to);
  const rangeFrom = selectedRange ? brazilDateStringToUTC(selectedRange.from) : null;
  const rangeTo = selectedRange ? brazilEndOfDayUTC(selectedRange.to) : null;

  const [processes, categoriesRaw, stageHistory, processRequests, ownerRows] =
    await Promise.all([
      prisma.process.findMany({
        where: { organizationId: access.organizationId, ...ownerFilter },
        select: {
          id: true,
          stageId: true,
          pipelineId: true,
          ownerId: true,
          contactId: true,
          quotaNumber: true,
          documentStatus: true,
          stageEnteredAt: true,
          createdAt: true,
          stage: { select: { name: true, color: true, isFinal: true } },
          clientName: true,
          value: true,
          contact: { select: { id: true, name: true } },
          owner: { select: { id: true, name: true } },
          deal: { select: { value: true } },
          pipeline: { select: { id: true, name: true, categoryId: true, category: { select: { name: true } } } },
        },
      }),
      // Árvore inteira (Categoria → Subcategoria → Etapa) — alimenta o
      // filtro de Categoria/Subcategoria E os rótulos com contexto de cada
      // etapa abaixo (sem isso, duas subcategorias com uma etapa chamada
      // "Finalizado" cada uma apareciam como se fossem a mesma barra).
      prisma.processCategory.findMany({
        where: { organizationId: access.organizationId },
        orderBy: { order: "asc" },
        include: {
          pipelines: {
            orderBy: { order: "asc" },
            select: { id: true, name: true, stages: { select: { id: true, name: true, color: true, order: true, isFinal: true } } },
          },
        },
      }),
      prisma.processStageHistory.findMany({
        where: { organizationId: access.organizationId, ...relatedProcessFilter },
        orderBy: [{ processId: "asc" }, { changedAt: "asc" }],
        select: { processId: true, fromStageId: true, toStageId: true, changedAt: true },
      }),
      prisma.processRequest.findMany({
        where: { organizationId: access.organizationId, ...relatedProcessFilter },
        select: { createdAt: true, resolvedAt: true },
      }),
      // Catálogo do filtro "responsável" — sempre TODOS os donos visíveis no
      // escopo base (ignora o `who` atual), senão escolher alguém some com
      // as outras opções do dropdown.
      prisma.process.findMany({
        where: { organizationId: access.organizationId, ...scopeWhere },
        select: { ownerId: true, owner: { select: { name: true } } },
        distinct: ["ownerId"],
      }),
    ]);

  const documentPendingCount = processes.reduce(
    (count, process) => count + (process.documentStatus === "DELIVERED" ? 0 : 1),
    0,
  );

  const ownerOptions = ownerRows
    .map((o) => ({ id: o.ownerId, name: o.owner.name }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

  const filterCategories = categoriesRaw.map((c) => ({
    id: c.id,
    name: c.name,
    pipelines: c.pipelines.map((p) => ({ id: p.id, name: p.name })),
  }));

  const unreadContactIds = await getContactsWithUnreadWhatsApp(
    access.organizationId,
    // Só processos COM contato: conversa de WhatsApp é indexada por contato,
    // então processo avulso nunca tem mensagem pra marcar.
    processes.map((p) => p.contact?.id).filter((id): id is string => !!id),
  );

  // ─── Catálogos derivados da árvore — etapa/subcategoria/categoria por id,
  // pra rotular e pra "tempo médio por etapa" cobrir também etapa sem
  // ninguém nela agora mas que já teve passagem no histórico.
  type StageCatalogEntry = {
    id: string;
    name: string;
    color: string | null;
    order: number;
    isFinal: boolean;
    pipelineId: string;
    pipelineName: string;
    categoryId: string;
    categoryName: string;
  };
  const stageCatalog = new Map<string, StageCatalogEntry>();
  for (const category of categoriesRaw) {
    for (const pipeline of category.pipelines) {
      for (const stage of pipeline.stages) {
        stageCatalog.set(stage.id, {
          ...stage,
          pipelineId: pipeline.id,
          pipelineName: pipeline.name,
          categoryId: category.id,
          categoryName: category.name,
        });
      }
    }
  }

  const stageCounts = new Map<string, { name: string; color: string | null; count: number; valueSum: number }>();
  for (const p of processes) {
    // Valor do negócio quando existe; sem negócio, o valor próprio do processo
    // (preenchido à mão no card "Dados do processo"). 0 só quando nenhum dos
    // dois foi informado — aí o processo conta na QUANTIDADE, mas não tem
    // valor conhecido pra somar.
    const value = Number(p.deal?.value ?? p.value ?? 0);
    const existing = stageCounts.get(p.stageId);
    const label = stageCatalog.has(p.stageId) ? `${p.pipeline.name} · ${p.stage.name}` : p.stage.name;
    if (existing) {
      existing.count += 1;
      existing.valueSum += value;
    } else {
      stageCounts.set(p.stageId, { name: label, color: p.stage.color, count: 1, valueSum: value });
    }
  }
  const maxStageCount = Math.max(1, ...Array.from(stageCounts.values()).map((s) => s.count));

  const staleProcesses = processes
    .filter((p) => !p.stage.isFinal && isStale(p.stageEnteredAt))
    .sort((a, b) => a.stageEnteredAt.getTime() - b.stageEnteredAt.getTime());

  // ─── Cálculos financeiros — valor total processado (soma do valor do
  // negócio de cada processo) e o ticket médio. Sem quebra "contemplado vs
  // pendente": todo processo que chega aqui JÁ foi contemplado (é a própria
  // condição pra entrar via "Adicionar ao processo" — ver
  // lib/processes/create.ts), então essa distinção nunca varia de verdade.
  let totalValue = 0;
  for (const p of processes) {
    totalValue += Number(p.deal?.value ?? p.value ?? 0);
  }
  const avgProcessValue = processes.length > 0 ? totalValue / processes.length : null;

  const valueByCategory = new Map<string, { name: string; count: number; value: number }>();
  for (const p of processes) {
    const value = Number(p.deal?.value ?? p.value ?? 0);
    const key = p.pipeline.categoryId;
    const prev = valueByCategory.get(key) ?? { name: p.pipeline.category.name, count: 0, value: 0 };
    prev.count += 1;
    prev.value += value;
    valueByCategory.set(key, prev);
  }
  const categoryBreakdown = Array.from(valueByCategory.values()).sort((a, b) => b.value - a.value);
  const maxCategoryValue = Math.max(1, ...categoryBreakdown.map((c) => c.value));

  // ─── Tempo por etapa e tempo até finalização ────────────────────────────
  // createProcessForDeal (lib/processes/create.ts) já grava a 1ª linha de
  // histórico na criação do processo (fromStageId null, toStageId = etapa
  // inicial da subcategoria) — history[0] É a entrada na 1ª etapa, não
  // precisa reconstruir nada antes dela.
  const ownerNameById = new Map(processes.map((p) => [p.ownerId, p.owner.name]));

  const historyByProcess = new Map<string, typeof stageHistory>();
  for (const h of stageHistory) {
    if (!historyByProcess.has(h.processId)) historyByProcess.set(h.processId, []);
    historyByProcess.get(h.processId)!.push(h);
  }

  const stageDurations = new Map<string, { totalMs: number; count: number }>();
  const finalizationDurationsMs: number[] = [];
  // Por Subcategoria — categorias diferentes (ex.: Imóvel vs Automóvel)
  // tendem a ter prazos bem diferentes; a média/mediana global sozinha
  // escondia isso.
  const finalizationByPipeline = new Map<string, number[]>();

  // ─── Processos adicionados por mês — todo processo já nasce contemplado
  // (ver nota acima), então isto é o que "contemplações por mês" queria
  // dizer na prática: quando cada cliente entrou no acompanhamento de
  // pós-venda. Período filtrado, ou os últimos 6 meses por padrão (mesma
  // janela do gráfico de evolução do relatório comercial — ver
  // lib/reports/trend.ts, compartilhado entre os dois relatórios).
  const { trendStart, trendEnd } = defaultTrendWindow(rangeFrom, rangeTo);
  const processesByMonth = buildMonthlyBuckets(trendStart, trendEnd).map((b) => ({
    ...b,
    breakdown: [] as { label: string; value: number }[],
    byOwner: new Map<string, number>(),
  }));

  for (const process of processes) {
    const history = historyByProcess.get(process.id) ?? [];
    const segments: { stageId: string; enteredAt: Date; exitedAt: Date | null }[] = [];
    if (history.length === 0) {
      // Não deveria acontecer no fluxo normal (createProcessForDeal sempre
      // grava a 1ª linha de histórico na criação, fromStageId null) — só
      // cobre dado legado/manual sem histórico nenhum: assume que está na
      // etapa atual desde que nasceu.
      segments.push({ stageId: process.stageId, enteredAt: process.createdAt, exitedAt: null });
    } else {
      // history[0] JÁ é a entrada na 1ª etapa (fromStageId null, gravado na
      // criação do processo) — não existe uma "etapa anterior" antes dele
      // pra reconstruir; usar `process.stageId` (a etapa ATUAL) como
      // fallback aqui inventava uma passagem fantasma de poucos milissegundos
      // atribuída à etapa errada.
      for (let i = 0; i < history.length; i++) {
        segments.push({ stageId: history[i].toStageId, enteredAt: history[i].changedAt, exitedAt: history[i + 1]?.changedAt ?? null });
      }
    }

    // Só etapas já concluídas (com saída conhecida) entram na média — a
    // etapa atual ainda está "em aberto", incluir ela penalizaria processo
    // recente e infla a média artificialmente pra baixo.
    for (const seg of segments) {
      if (seg.exitedAt === null) continue;
      const prev = stageDurations.get(seg.stageId) ?? { totalMs: 0, count: 0 };
      prev.totalMs += seg.exitedAt.getTime() - seg.enteredAt.getTime();
      prev.count += 1;
      stageDurations.set(seg.stageId, prev);
    }

    if (process.createdAt >= trendStart && process.createdAt <= trendEnd) {
      const parts = getBrazilParts(process.createdAt);
      const bucket = findBucket(processesByMonth, false, parts);
      if (bucket) {
        bucket.value += 1;
        // Chave por ownerId, não por nome — dois responsáveis com o mesmo
        // nome (comum, nome brasileiro) misturariam a contagem dos dois
        // num "breakdown" só.
        bucket.byOwner.set(process.ownerId, (bucket.byOwner.get(process.ownerId) ?? 0) + 1);
      }
    }
    const finalSegment = segments.find((s) => stageCatalog.get(s.stageId)?.isFinal);
    if (finalSegment) {
      const ms = finalSegment.enteredAt.getTime() - process.createdAt.getTime();
      finalizationDurationsMs.push(ms);
      const list = finalizationByPipeline.get(process.pipelineId) ?? [];
      list.push(ms);
      finalizationByPipeline.set(process.pipelineId, list);
    }
  }

  for (const bucket of processesByMonth) {
    bucket.breakdown = Array.from(bucket.byOwner.entries())
      .map(([ownerId, value]) => ({ label: ownerNameById.get(ownerId) ?? "—", value }))
      .sort((a, b) => b.value - a.value);
  }

  const stageTimeBreakdown = Array.from(stageDurations.entries())
    .map(([stageId, d]) => {
      const stage = stageCatalog.get(stageId);
      return {
        id: stageId,
        name: stage ? `${stage.pipelineName} · ${stage.name}` : "Etapa removida",
        order: stage?.order ?? 999,
        avgMs: d.totalMs / d.count,
      };
    })
    .sort((a, b) => a.order - b.order);
  const maxStageAvgMs = Math.max(1, ...stageTimeBreakdown.map((s) => s.avgMs));

  const finalizationStats = stats(finalizationDurationsMs);

  // Nome da subcategoria pra cada linha da tabela de tempo por subcategoria
  // — só entram subcategorias com pelo menos 1 finalização registrada
  // (senão a tabela mostraria uma fileira de travessões pra subcategoria
  // nova sem histórico nenhum ainda).
  const pipelineNameById = new Map<string, string>();
  for (const category of categoriesRaw) {
    for (const pipeline of category.pipelines) pipelineNameById.set(pipeline.id, `${category.name} · ${pipeline.name}`);
  }
  const timeByPipeline = Array.from(finalizationByPipeline.keys())
    .map((id) => ({
      id,
      name: pipelineNameById.get(id) ?? "Subcategoria removida",
      finalization: stats(finalizationByPipeline.get(id) ?? []),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

  // ─── Solicitações do consultor pro administrativo ("Solicitar" no
  // detalhe do processo) — quantas ainda esperam resposta e, das já
  // respondidas, quanto tempo em média o administrativo levou.
  const pendingRequestsCount = processRequests.filter((r) => !r.resolvedAt).length;
  const requestStats = stats(processRequests.filter((r) => r.resolvedAt).map((r) => r.resolvedAt!.getTime() - r.createdAt.getTime()));

  // ─── Cliente com mais cotas — cada Process é UMA cota de consórcio; quem
  // tem mais de um Process comprou mais de uma cota ao mesmo tempo. Só
  // entra quem tem mais de uma (ter 1 é o padrão, não é destaque nenhum).
  // Agrupa por contato — processo avulso (sem contactId, ver model Process)
  // fica de fora deste ranking: ele não tem cliente do CRM pra agregar cota.
  const cotasByContact = new Map<string, { name: string; count: number; quotaNumbers: string[]; value: number }>();
  for (const p of processes) {
    if (!p.contactId || !p.contact) continue;
    const prev = cotasByContact.get(p.contactId) ?? { name: p.contact.name, count: 0, quotaNumbers: [], value: 0 };
    prev.count += 1;
    prev.value += Number(p.deal?.value ?? p.value ?? 0);
    if (p.quotaNumber) prev.quotaNumbers.push(p.quotaNumber);
    cotasByContact.set(p.contactId, prev);
  }
  const topQuotaClients = Array.from(cotasByContact.entries())
    .map(([contactId, c]) => ({ id: contactId, ...c }))
    .filter((c) => c.count > 1)
    .sort((a, b) => b.count - a.count)
    .slice(0, 8);

  return {
    processes,
    filterCategories,
    ownerOptions,
    documentPendingCount,
    staleProcesses,
    unreadContactIds,
    pendingRequestsCount,
    totalValue,
    avgProcessValue,
    finalizationStats,
    requestStats,
    processesByMonth,
    categoryBreakdown,
    maxCategoryValue,
    stageCounts,
    maxStageCount,
    stageTimeBreakdown,
    maxStageAvgMs,
    timeByPipeline,
    topQuotaClients,
  };
}
