"use client";

import { useEffect, useState } from "react";
import { ChevronRight } from "lucide-react";
import { SidePanel } from "@/components/side-panel";
import { DayGroupedList, DetailHeader, DetailSkeleton, type DetailRow } from "./report-detail-list";
import type { MeetingListKind, MeetingRow, MeetingsListResult } from "@/lib/reports/meetings-list";

const KIND_TITLE: Record<MeetingListKind, string> = {
  VISIT: "Visitas realizadas",
  VIDEO_CALL: "Videochamadas realizadas",
  SCHEDULED: "Encontros agendados",
  NO_SHOW: "Não compareceram",
  RESCHEDULED: "Encontros remarcados",
};

const OUTCOME_LABEL: Record<MeetingRow["outcome"], { text: string; tone: "default" | "good" | "bad" | "warn" }> = {
  ATTENDED: { text: "Compareceu", tone: "good" },
  NO_SHOW: { text: "Não compareceu", tone: "bad" },
  RESCHEDULED: { text: "Remarcado", tone: "warn" },
  PENDING: { text: "Ainda não aconteceu", tone: "default" },
};

/**
 * O NÚMERO do detalhamento do card "Videochamadas e visitas" vira um botão:
 * abre a lista dos clientes/negócios que formam aquela contagem, no mesmo
 * período do relatório. Só carrega ao abrir.
 */
export function MeetingsListButton({
  kind,
  count,
  ownerId,
  ownerName,
  photoUrl,
  fromIso,
  toIso,
  periodLabel,
}: {
  kind: MeetingListKind;
  count: number;
  ownerId: string;
  ownerName: string;
  photoUrl: string | null;
  fromIso: string | null;
  toIso: string | null;
  periodLabel: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Ver a lista"
        className="group/link inline-flex items-center gap-1 rounded-md text-xl font-semibold tabular-nums text-brand underline decoration-brand/30 underline-offset-4 transition-colors hover:decoration-brand"
      >
        {count.toLocaleString("pt-BR")}
        <ChevronRight className="h-4 w-4 transition-transform group-hover/link:translate-x-0.5" strokeWidth={2.25} />
      </button>
      {open && (
        <MeetingsPanel
          kind={kind}
          ownerId={ownerId}
          ownerName={ownerName}
          photoUrl={photoUrl}
          fromIso={fromIso}
          toIso={toIso}
          periodLabel={periodLabel}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function MeetingsPanel({
  kind,
  ownerId,
  ownerName,
  photoUrl,
  fromIso,
  toIso,
  periodLabel,
  onClose,
}: {
  kind: MeetingListKind;
  ownerId: string;
  ownerName: string;
  photoUrl: string | null;
  fromIso: string | null;
  toIso: string | null;
  periodLabel: string;
  onClose: () => void;
}) {
  const [data, setData] = useState<MeetingsListResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ ownerId, kind });
    if (fromIso) params.set("from", fromIso);
    if (toIso) params.set("to", toIso);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    setError(null);
    fetch(`/api/reports/meetings?${params.toString()}`, { signal: controller.signal })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error ?? `Erro ${res.status}`);
        setData(body as MeetingsListResult);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "Não deu pra carregar a lista.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [ownerId, kind, fromIso, toIso, attempt]);

  const rows: DetailRow[] = (data?.items ?? []).map((m) => {
    const typeLabel = m.type === "VISIT" ? "Visita" : "Videochamada";
    const outcome = OUTCOME_LABEL[m.outcome];
    // Só mostra o que a lista ainda não diz: nas listas de visitas ou de
    // videochamadas o tipo já está no título do painel.
    const meta = kind === "SCHEDULED" ? `${typeLabel} · ${outcome.text}` : kind === "NO_SHOW" || kind === "RESCHEDULED" ? typeLabel : null;
    return {
      id: m.id,
      at: m.at,
      title: m.contactName ?? m.dealName ?? "Sem cliente vinculado",
      subtitle: m.dealName && m.dealName !== m.contactName ? m.dealName : null,
      meta,
      tone: kind === "SCHEDULED" ? outcome.tone : "default",
      href: m.dealId ? `/negocios/${m.dealId}` : m.contactId ? `/clientes/${m.contactId}` : null,
    };
  });

  return (
    <SidePanel onClose={onClose} title={KIND_TITLE[kind]} maxWidth="max-w-xl">
      <DetailHeader
        name={ownerName}
        photoUrl={photoUrl}
        periodLabel={periodLabel}
        countText={data ? `${data.total.toLocaleString("pt-BR")} ${data.total === 1 ? "encontro" : "encontros"}` : null}
      />

      <div className="mt-5 flex-1">
        {loading ? (
          <DetailSkeleton />
        ) : error ? (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-500/20 dark:bg-red-500/10 dark:text-red-400">
            {error}{" "}
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="font-medium underline">
              Tentar de novo
            </button>
          </div>
        ) : rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-neutral-400 dark:text-neutral-500">Nenhum encontro neste período.</p>
        ) : (
          <>
            <DayGroupedList rows={rows} />
            {data?.truncated && (
              <p className="mt-4 text-xs text-neutral-500 dark:text-neutral-400">
                Mostrando os {data.items.length.toLocaleString("pt-BR")} mais recentes de {data.total.toLocaleString("pt-BR")}. Escolha um período menor para ver todos.
              </p>
            )}
          </>
        )}
      </div>
    </SidePanel>
  );
}
