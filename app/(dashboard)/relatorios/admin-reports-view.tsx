import Link from "next/link";
import {
  Clock,
  CircleCheck,
  CircleDollarSign,
  FileWarning,
  MessageCircle,
  Flag,
  Inbox,
  TrendingUp,
  Layers,
  Wallet,
} from "lucide-react";
import { requireProcessAccess } from "@/lib/processes/access";
import { getAdminReportData } from "@/lib/reports/admin-data";
import { runWithTenant } from "@/lib/tenant-context";
import { STALE_DEAL_DAYS } from "@/lib/stale";
import { daysSince, formatDuration, formatCurrency } from "@/lib/format";
import { Avatar } from "@/components/avatar";
import { Leaderboard } from "@/components/leaderboard";
import { TrendAreaChart } from "@/components/charts/trend-area-chart";
import { BarRow } from "./bar-row";
import { DateRangeFilter } from "./date-range-filter";
import { ExportButton } from "./export-button";
import { TeamOwnerFilter } from "./team-owner-filter";
import { ProcessPipelineFilter } from "./process-pipeline-filter";

/**
 * Relatório do Administrativo (pós-venda) — substitui o dashboard de
 * vendas (funil/metas não fazem sentido aqui). Foco no que o administrativo
 * precisa saber de relance: quantos processos em cada etapa, quantos
 * parados, quantos com pagamento/documentação pendente — e, desde a
 * Categoria/Subcategoria (Imóvel/Automóvel × Aquisição/Construção/...),
 * tudo isso quebrado por essa hierarquia também, com os cálculos
 * financeiros (valor total, por categoria) e os tempos (média E mediana)
 * que o time pediu. Sem métrica de "contemplado" separada — todo processo
 * aqui já nasce contemplado (é a própria condição pra entrar via
 * "Adicionar ao processo", ver lib/processes/create.ts), então essa
 * distinção nunca varia de verdade.
 */
export async function AdminReportsView({
  from,
  to,
  who,
  pipelineId,
}: {
  from?: string;
  to?: string;
  who?: string;
  /** Id de ProcessPipeline (Subcategoria) — vazio/undefined = todas juntas. */
  pipelineId?: string;
}) {
  const access = await requireProcessAccess();
  if (!access.ok) return null;

  return runWithTenant(access.organizationId, async () => {
  const {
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
    processes,
  } = await getAdminReportData(access, { from, to, who, pipelineId });

  return (
    <div className="space-y-6 lg:space-y-8">
      {/* Mesmo ajuste de app/(dashboard)/relatorios/page.tsx (ver comentário
          lá) — flex-col + xl:flex-row/flex-nowrap em vez de flex-wrap+
          justify-between, que saltava o bloco de filtros pro lado esquerdo
          assim que crescia demais pra caber ao lado do título. */}
      <div className="flex flex-col gap-4 xl:flex-row xl:flex-nowrap xl:items-end xl:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-neutral-900 dark:text-neutral-100 lg:text-2xl">
            Relatório do Administrativo
          </h1>
          <p className="mt-1 text-sm text-neutral-500 dark:text-neutral-400">Acompanhamento de pós-venda.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 xl:shrink-0">
          <ProcessPipelineFilter categories={filterCategories} />
          <TeamOwnerFilter teams={[]} members={ownerOptions} />
          <DateRangeFilter />
          <ExportButton endpoint="/api/reports/export/processos" />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 lg:gap-4">
        <StatTile icon={CircleCheck} label="Total de processos" value={processes.length} />
        <StatTile icon={FileWarning} label="Com documentação pendente" value={documentPendingCount} />
        <StatTile icon={Clock} label={`Parados ${STALE_DEAL_DAYS}+ dias`} value={staleProcesses.length} />
        <StatTile icon={MessageCircle} label="Com mensagem não lida" value={unreadContactIds.size} />
        <StatTile icon={Inbox} label="Solicitações pendentes" value={pendingRequestsCount} />
      </div>

      <div>
        <h2 className="mb-3 text-sm font-medium text-neutral-700 dark:text-neutral-300">Valores</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:gap-4">
          <StatTile icon={Wallet} label="Valor total em processo" value={formatCurrency(totalValue)} />
          <StatTile
            icon={CircleDollarSign}
            label="Ticket médio por processo"
            value={avgProcessValue !== null ? formatCurrency(avgProcessValue) : "—"}
          />
        </div>
      </div>

      <div>
        <h2 className="mb-3 text-sm font-medium text-neutral-700 dark:text-neutral-300">Tempos (média · mediana)</h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:gap-4">
          <StatTile
            icon={Flag}
            label="Até finalização"
            value={finalizationStats.avgMs !== null ? formatDuration(finalizationStats.avgMs) : "—"}
            hint={finalizationStats.medianMs !== null ? `mediana ${formatDuration(finalizationStats.medianMs)}` : undefined}
          />
          <StatTile
            icon={Inbox}
            label="Resposta a solicitações"
            value={requestStats.avgMs !== null ? formatDuration(requestStats.avgMs) : "—"}
            hint={requestStats.medianMs !== null ? `mediana ${formatDuration(requestStats.medianMs)}` : undefined}
          />
        </div>
      </div>

      <div className="card p-5">
        <div className="mb-1 flex items-center gap-2">
          <TrendingUp className="h-4 w-4 text-neutral-400 dark:text-neutral-500" strokeWidth={2} />
          <h2 className="text-sm font-medium text-neutral-900 dark:text-neutral-100">Processos adicionados por mês</h2>
        </div>
        <p className="mb-6 text-xs text-neutral-400 dark:text-neutral-500">
          Quando cada cliente entrou no acompanhamento de pós-venda — o filtro de data acima afeta só este gráfico; o
          resto do painel é sempre o estado atual.
        </p>
        <TrendAreaChart
          data={processesByMonth}
          format={{ type: "count", singular: "processo", plural: "processos" }}
        />
      </div>

      {categoryBreakdown.length > 1 && (
        <div className="card p-5">
          <div className="mb-1 flex items-center gap-2">
            <Layers className="h-4 w-4 text-neutral-400 dark:text-neutral-500" strokeWidth={2} />
            <h2 className="text-sm font-medium text-neutral-900 dark:text-neutral-100">Processos e valor por categoria</h2>
          </div>
          <p className="mb-4 text-xs text-neutral-400 dark:text-neutral-500">Soma do valor do negócio de cada processo.</p>
          <div className="space-y-3">
            {categoryBreakdown.map((c) => (
              <BarRow
                key={c.name}
                label={c.name}
                value={c.value}
                max={maxCategoryValue}
                displayValue={`${formatCurrency(c.value)} · ${c.count}`}
              />
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-12 gap-5">
        <div className="card col-span-12 p-5 lg:col-span-6">
          <h2 className="mb-4 text-sm font-medium text-neutral-900 dark:text-neutral-100">Processos por etapa</h2>
          {stageCounts.size === 0 ? (
            <p className="py-8 text-center text-sm text-neutral-400 dark:text-neutral-500">Nenhum processo ainda.</p>
          ) : (
            <div className="space-y-3">
              {Array.from(stageCounts.values()).map((stage) => (
                <BarRow
                  key={stage.name}
                  label={stage.name}
                  value={stage.count}
                  max={maxStageCount}
                  displayValue={`${stage.count} · ${formatCurrency(stage.valueSum)}`}
                  color={stage.color}
                />
              ))}
            </div>
          )}
        </div>

        <div className="card col-span-12 p-5 lg:col-span-6">
          <h2 className="mb-1 text-sm font-medium text-neutral-900 dark:text-neutral-100">Tempo médio por etapa</h2>
          <p className="mb-4 text-xs text-neutral-400 dark:text-neutral-500">
            Só considera passagens já concluídas — quem está na etapa agora ainda não entra na média.
          </p>
          {stageTimeBreakdown.length === 0 ? (
            <p className="py-8 text-center text-sm text-neutral-400 dark:text-neutral-500">
              Nenhuma mudança de etapa registrada ainda.
            </p>
          ) : (
            <div className="space-y-3">
              {stageTimeBreakdown.map((stage) => (
                <BarRow
                  key={stage.id}
                  label={stage.name}
                  value={stage.avgMs}
                  max={maxStageAvgMs}
                  displayValue={formatDuration(stage.avgMs)}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {timeByPipeline.length > 1 && (
        <div className="card overflow-x-auto p-5">
          <h2 className="mb-1 text-sm font-medium text-neutral-900 dark:text-neutral-100">Tempo por subcategoria</h2>
          <p className="mb-4 text-xs text-neutral-400 dark:text-neutral-500">
            Categorias diferentes costumam ter prazo bem diferente — aqui não é uma média só, é por subcategoria.
          </p>
          <table className="w-full min-w-[420px] text-sm">
            <thead>
              <tr className="border-b border-neutral-100 text-left text-xs text-neutral-400 dark:border-neutral-800 dark:text-neutral-500">
                <th className="pb-2 font-medium">Subcategoria</th>
                <th className="pb-2 font-medium">Até finalização (média)</th>
                <th className="pb-2 font-medium">Até finalização (mediana)</th>
              </tr>
            </thead>
            <tbody>
              {timeByPipeline.map((row) => (
                <tr key={row.id} className="border-b border-neutral-50 last:border-0 dark:border-neutral-900">
                  <td className="py-2 pr-3 text-neutral-800 dark:text-neutral-200">{row.name}</td>
                  <td className="py-2 pr-3 tabular-nums text-neutral-600 dark:text-neutral-300">
                    {row.finalization.avgMs !== null ? formatDuration(row.finalization.avgMs) : "—"}
                  </td>
                  <td className="py-2 tabular-nums text-neutral-500 dark:text-neutral-400">
                    {row.finalization.medianMs !== null ? formatDuration(row.finalization.medianMs) : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {topQuotaClients.length > 0 && (
        <div className="card p-5">
          <h2 className="mb-1 text-sm font-medium text-neutral-900 dark:text-neutral-100">Clientes com mais cotas</h2>
          <p className="mb-4 text-xs text-neutral-400 dark:text-neutral-500">
            Quem tem mais de um processo — mais de uma cota de consórcio ao mesmo tempo.
          </p>
          <Leaderboard
            entries={topQuotaClients.map((c) => ({
              id: c.id,
              name: c.name,
              photoUrl: null,
              primaryValue: `${c.count} cotas`,
              secondaryValue:
                (c.quotaNumbers.length > 0 ? `Cotas ${c.quotaNumbers.join(", ")} · ` : "") + formatCurrency(c.value),
            }))}
            emptyLabel="Nenhum cliente com mais de uma cota ainda"
          />
        </div>
      )}

      {staleProcesses.length > 0 && (
        <div>
          <h2 className="mb-3 text-sm font-medium text-neutral-700 dark:text-neutral-300">
            Processos parados (sem trocar de etapa há {STALE_DEAL_DAYS}+ dias)
          </h2>
          <div className="space-y-2">
            {staleProcesses.map((process) => (
              <Link
                key={process.id}
                href={`/processos/${process.id}`}
                className="card flex items-center justify-between p-3 text-sm hover:border-neutral-300 dark:hover:border-neutral-700"
              >
                <span className="flex items-center gap-2 text-neutral-800 dark:text-neutral-200">
                  <Avatar name={process.contact?.name ?? process.clientName ?? "?"} size="xs" />
                  {process.contact?.name ?? process.clientName ?? "Sem nome"}
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-red-600 dark:text-red-400">
                  <Clock className="h-3 w-3" strokeWidth={2} />
                  {process.pipeline.name} · {process.stage.name} · {daysSince(process.stageEnteredAt)}d
                </span>
              </Link>
            ))}
          </div>
        </div>
      )}
    </div>
  );
  });
}

function StatTile({
  icon: Icon,
  label,
  value,
  hint,
}: {
  icon: typeof Clock;
  label: string;
  value: number | string;
  hint?: string;
}) {
  return (
    <div className="card p-3 lg:p-4">
      <div className="mb-2 flex items-center justify-between">
        <p className="truncate text-xs font-medium tracking-wide text-neutral-500 uppercase dark:text-neutral-400">{label}</p>
        <Icon className="h-3.5 w-3.5 shrink-0 text-neutral-300 dark:text-neutral-600" strokeWidth={2} />
      </div>
      <p className="text-lg font-semibold tracking-tight tabular-nums text-neutral-900 dark:text-neutral-100 lg:text-2xl">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-neutral-400 dark:text-neutral-500">{hint}</p>}
    </div>
  );
}
