"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { notifyDataChanged } from "@/lib/data-changed";
import {
  Ban,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eraser,
  ExternalLink,
  FileText,
  HelpCircle,
  Loader2,
  Plus,
  RotateCcw,
  Send,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { CurrencyInput } from "@/components/currency-input";
import { ProposalFormDialog } from "@/components/proposals/proposal-form-dialog";
import { formatCurrency } from "@/lib/format";
import { proposalApi } from "@/lib/proposals/client";
import { parseProposalFields, type ProposalFields } from "@/lib/proposals/validate";
import { trackUse } from "@/lib/feature-usage/track";
import type { FeatureKey } from "@/lib/feature-usage/features";
import {
  PROPOSAL_STATUS_LABEL,
  allowedProposalActions,
  creditPerQuota,
  formatPercent,
  isProposalOpen,
  type ProposalAction,
  type ProposalDTO,
} from "@/lib/proposals/types";

// Mesmo fuso do resto do sistema (MS, UTC-4) — NÃO "America/Sao_Paulo", que
// adianta 1h (ver lib/timezone.ts).
const TZ = "America/Campo_Grande";
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: TZ });
const fmtDateTime = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: TZ });

type ConfirmKind = "send" | "accept" | "decline" | "redo" | "cancel" | "delete";

const CONFIRM_COPY: Record<ConfirmKind, { title: string; description: string; label: string; danger: boolean }> = {
  send: {
    title: "Você já enviou esta proposta ao cliente?",
    description:
      "Marque como enviada só depois de mandar o PDF de verdade (WhatsApp, e-mail...). A partir daí os valores ficam travados. Para mudar, use Refazer.",
    label: "Sim, foi enviada",
    danger: false,
  },
  accept: {
    title: "O cliente aceitou esta proposta?",
    description: "A proposta fecha como aceita e entra no relatório de conversão.",
    label: "Sim, aceitou",
    danger: false,
  },
  decline: {
    title: "O cliente não aceitou esta proposta?",
    description: "A proposta fecha como recusada e entra no relatório. Se ele só pediu outra condição, use Refazer.",
    label: "Sim, não aceitou",
    danger: true,
  },
  redo: {
    title: "Refazer esta proposta?",
    description:
      "A atual fica no histórico como Refeita (não conta como recusa) e nasce uma nova revisão com os mesmos valores para você ajustar.",
    label: "Refazer",
    danger: false,
  },
  cancel: {
    title: "Cancelar esta proposta?",
    description: "Ela continua no histórico como cancelada. Propostas não são apagadas depois de geradas.",
    label: "Cancelar proposta",
    danger: true,
  },
  delete: {
    title: "Apagar este rascunho?",
    description: "Só rascunhos podem ser apagados. Esta proposta some de vez.",
    label: "Apagar",
    danger: true,
  },
};

const STATUS_GUIDANCE: Record<ProposalDTO["status"], { title: string; detail: string }> = {
  DRAFT: {
    title: "Preencha e gere o documento",
    detail: "Rascunho ainda não virou PDF. Pode editar ou apagar sem deixar histórico.",
  },
  GENERATED: {
    title: "Salve o PDF e envie ao cliente",
    detail: "Gerar ou imprimir não marca como enviada. Clique em enviar só depois de mandar o arquivo.",
  },
  SENT: {
    title: "Aguardando resposta",
    detail: "Valores travados. Se o cliente pedir outra condição, use Refazer; se recusou, use Não aceitou.",
  },
  ACCEPTED: {
    title: "Cliente aceitou",
    detail: "Desfecho final. Esta proposta entra na conversão como aceita.",
  },
  DECLINED: {
    title: "Cliente não aceitou",
    detail: "Conta como recusa. Se ele voltar depois, crie uma nova a partir desta.",
  },
  SUPERSEDED: {
    title: "Revisão refeita",
    detail: "Não conta como recusa. Existe uma revisão mais nova para ajustar a condição pedida.",
  },
  CANCELLED: {
    title: "Cancelada",
    detail: "Descartada por erro ou duplicidade. Permanece no histórico.",
  },
};

const STATUS_BADGE_STYLE: Record<ProposalDTO["status"], string> = {
  DRAFT: "bg-amber-500/10 text-amber-700 border-amber-500/30 dark:text-amber-400",
  GENERATED: "bg-blue-500/10 text-blue-700 border-blue-500/30 dark:text-blue-400",
  SENT: "bg-indigo-500/10 text-indigo-700 border-indigo-500/30 dark:text-indigo-400",
  ACCEPTED: "bg-emerald-500/10 text-emerald-700 border-emerald-500/30 dark:text-emerald-400",
  DECLINED: "bg-rose-500/10 text-rose-700 border-rose-500/30 dark:text-rose-400",
  SUPERSEDED: "bg-neutral-100 text-neutral-600 border-neutral-200 dark:bg-neutral-800 dark:text-neutral-400 dark:border-neutral-700",
  CANCELLED: "bg-neutral-100 text-neutral-500 border-neutral-200 dark:bg-neutral-800 dark:text-neutral-500 dark:border-neutral-700",
};

/** Ver o estado `shown` em ProposalsCard. */
type ShownCard = { kind: "latest" } | { kind: "empty" } | { kind: "loaded"; id: string };

export function ProposalsCard({
  dealId,
  proposals,
  defaultDescription,
  embedded = false,
}: {
  dealId: string;
  proposals: ProposalDTO[];
  defaultDescription: string;
  embedded?: boolean;
}) {
  const router = useRouter();
  const [form, setForm] = useState<{ proposal: ProposalDTO | null } | null>(null);
  const [confirm, setConfirm] = useState<{ kind: ConfirmKind; proposal: ProposalDTO } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  // Qual revisão ocupa o card de cima. "latest" é o padrão (a mais recente);
  // "empty" é depois do Limpar, com o card fora da tela; "loaded" é uma
  // revisão trazida do histórico pelo "Carregar proposta". Nada disso vai pro
  // banco — é só qual revisão está à mostra agora, nesta aba, neste navegador.
  const [shown, setShown] = useState<ShownCard>({ kind: "latest" });

  async function perform<T>(
    proposal: ProposalDTO,
    call: () => Promise<{ ok: true; data: T } | { ok: false; error: string }>,
    feature?: FeatureKey,
  ): Promise<T | null> {
    setBusyId(proposal.id);
    setError(null);
    const res = await call();
    setBusyId(null);
    router.refresh();
    notifyDataChanged();
    if (!res.ok) {
      setError(res.error);
      return null;
    }
    if (feature) trackUse(feature);
    return res.data;
  }

  async function runConfirmed(kind: ConfirmKind, p: ProposalDTO) {
    switch (kind) {
      case "send":
        await perform(p, () => proposalApi.action(p.id, "send"), "proposta.enviada");
        break;
      case "accept":
        await perform(p, () => proposalApi.action(p.id, "accept"), "proposta.aceita");
        break;
      case "decline":
        await perform(p, () => proposalApi.action(p.id, "decline"), "proposta.recusada");
        break;
      case "cancel":
        await perform(p, () => proposalApi.action(p.id, "cancel"));
        break;
      case "delete":
        await perform(p, () => proposalApi.remove(p.id));
        break;
      case "redo": {
        const result = await perform(p, () => proposalApi.action<{ superseded: ProposalDTO; created: ProposalDTO }>(p.id, "redo"), "proposta.refeita");
        if (result) setForm({ proposal: result.created });
        break;
      }
    }
    setConfirm(null);
  }

  async function generateAndOpen(p: ProposalDTO) {
    const res = await perform(p, () => proposalApi.action(p.id, "generate"));
    if (res) router.push(`/propostas/${p.id}`);
  }

  async function duplicateFrom(p: ProposalDTO) {
    const created = await perform(p, () => proposalApi.createFrom(dealId, p.id));
    if (created) setForm({ proposal: created });
  }

  async function saveInline(p: ProposalDTO, fields: ProposalFields): Promise<ProposalDTO | null> {
    setBusyId(p.id);
    setError(null);
    const result = await proposalApi.update(p.id, fields);
    setBusyId(null);
    if (!result.ok) {
      setError(result.error);
      return null;
    }
    return result.data;
  }

  const open = proposals.filter((p) => isProposalOpen(p.status)).length;
  const latest = proposals[0] ?? null;
  // A revisão carregada pode ter sumido da lista enquanto estava à mostra
  // (outra aba apagou, router.refresh trouxe dados novos) — nesse caso cai
  // pra mais recente em vez de ficar com um card fantasma.
  const loaded = shown.kind === "loaded" ? (proposals.find((p) => p.id === shown.id) ?? null) : null;
  const shownProposal = shown.kind === "empty" ? null : (loaded ?? latest);
  // O histórico lista todas as outras — era `slice(1)`, que presumia que o
  // card de cima é sempre a primeira. Com o Limpar e o Carregar isso deixou
  // de valer: limpo, o histórico mostra todas; com a Revisão 1 carregada, ela
  // sai do histórico e a 3 entra.
  const pastRevisions = proposals.filter((p) => p.id !== shownProposal?.id);

  /**
   * Limpar abre o histórico junto — é de lá que se traz uma revisão de volta,
   * e deixá-lo fechado esconderia a única saída.
   *
   * Isso é um setState de uma vez, de propósito. Já foi um valor derivado
   * (`showHistory || shown.kind === "empty"`), e aí o botão de recolher
   * parava de funcionar com o card limpo: o clique virava `showHistory`
   * pra false, mas a condição derivada continuava verdadeira e o histórico
   * nunca fechava. Abrindo por ação, o clique do usuário sempre manda.
   */
  function clearCard() {
    setShown({ kind: "empty" });
    setShowHistory(true);
  }

  return (
    <div
      className={`overflow-hidden border text-sm shadow-xs ${
        embedded
          ? "border-neutral-300 border-l-2 border-l-brand bg-neutral-50/60 dark:border-neutral-800 dark:border-l-brand dark:bg-neutral-900/40"
          : "card border-neutral-200 dark:border-neutral-800/80"
      }`}
    >
      {/* Cabeçalho */}
      <div className="border-b border-neutral-200 p-3.5 sm:p-4 dark:border-neutral-800">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0 flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-light text-brand dark:bg-brand-light/20">
              <FileText className="h-4 w-4" strokeWidth={2} />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-semibold text-neutral-900 dark:text-neutral-100">Propostas</h3>
                {open > 0 && (
                  <span className="hidden xs:inline-block rounded-full border border-brand/30 bg-brand-light/30 px-2 py-0.5 text-[11px] font-medium text-brand dark:text-brand-light">
                    {open} em aberto
                  </span>
                )}
              </div>
            </div>
          </div>
          <button type="button" onClick={() => setForm({ proposal: null })} className="btn-primary btn-sm shrink-0">
            <Plus className="h-3.5 w-3.5" strokeWidth={2.5} />
            Nova Proposta
          </button>
        </div>
      </div>

      <div className="p-3.5 sm:p-4 space-y-3">
        {error && (
          <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-400">
            {error}
          </p>
        )}

        {proposals.length === 0 ? (
          <div className="border border-dashed border-neutral-300 p-6 text-center dark:border-neutral-700 rounded-lg">
            <FileText className="mx-auto h-7 w-7 text-neutral-300 dark:text-neutral-600" strokeWidth={1.8} />
            <p className="mt-2 text-sm font-medium text-neutral-800 dark:text-neutral-200">Nenhuma proposta criada</p>
            <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
              Crie uma proposta comercial para gerar a folha A4 e exportar o PDF.
            </p>
            <button type="button" onClick={() => setForm({ proposal: null })} className="btn-primary btn-sm mt-3">
              <Plus className="h-3.5 w-3.5" strokeWidth={2.5} />
              Criar Primeira Proposta
            </button>
          </div>
        ) : (
          <>
            {/* Proposta Ativa / Mais Recente — ou a revisão carregada do
                histórico. Fica fora da tela depois do "Limpar". */}
            {shownProposal ? (
              <ActiveProposalCard
                // O id no key é o que faz o card remontar ao carregar outra
                // revisão: sem isso o React reaproveitaria a instância e os
                // cinco inputs continuariam com os números da revisão antiga.
                key={`${shownProposal.id}:${shownProposal.status}`}
                p={shownProposal}
                busy={busyId === shownProposal.id}
                onSave={(fields) => saveInline(shownProposal, fields)}
                onGenerate={() => generateAndOpen(shownProposal)}
                onDuplicate={() => duplicateFrom(shownProposal)}
                onConfirm={(kind) => setConfirm({ kind, proposal: shownProposal })}
                onClear={clearCard}
              />
            ) : (
              <div className="border border-dashed border-neutral-300 p-6 text-center dark:border-neutral-700 rounded-lg">
                <FileText className="mx-auto h-7 w-7 text-neutral-300 dark:text-neutral-600" strokeWidth={1.8} />
                <p className="mt-2 text-sm font-medium text-neutral-800 dark:text-neutral-200">Criar nova proposta</p>
                {/* Deixa explícito que nada foi apagado — senão "limpei e as
                    propostas sumiram" vira um susto justificado. */}
                <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">
                  O card foi limpo. As revisões continuam salvas no histórico abaixo.
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  <button type="button" onClick={() => setForm({ proposal: null })} className="btn-primary btn-sm">
                    <Plus className="h-3.5 w-3.5" strokeWidth={2.5} />
                    Criar nova proposta
                  </button>
                  <button type="button" onClick={() => setShown({ kind: "latest" })} className="btn-ghost btn-sm">
                    <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} />
                    Voltar a mais recente
                  </button>
                </div>
              </div>
            )}

            {/* Histórico de Revisões Anteriores */}
            {pastRevisions.length > 0 && (
              <div className="pt-2 border-t border-neutral-200/80 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={() => setShowHistory(!showHistory)}
                  className="flex w-full items-center justify-between py-1.5 text-xs font-medium text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200 transition-colors"
                >
                  <span className="flex items-center gap-1.5">
                    <RotateCcw className="h-3.5 w-3.5 text-neutral-400" />
                    Histórico de revisões anteriores ({pastRevisions.length})
                  </span>
                  {showHistory ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                </button>

                {showHistory && (
                  <div className="mt-2 space-y-2">
                    {pastRevisions.map((p) => (
                      <PastRevisionRow
                        key={p.id}
                        p={p}
                        busy={busyId === p.id}
                        onDuplicate={() => duplicateFrom(p)}
                        onLoad={() => setShown({ kind: "loaded", id: p.id })}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {form && (
        <ProposalFormDialog
          dealId={dealId}
          proposal={form.proposal}
          defaultDescription={defaultDescription}
          onClose={() => setForm(null)}
        />
      )}

      {confirm && (
        <ConfirmDialog
          title={CONFIRM_COPY[confirm.kind].title}
          description={CONFIRM_COPY[confirm.kind].description}
          confirmLabel={CONFIRM_COPY[confirm.kind].label}
          danger={CONFIRM_COPY[confirm.kind].danger}
          onClose={() => setConfirm(null)}
          onConfirm={() => runConfirmed(confirm.kind, confirm.proposal)}
        />
      )}
    </div>
  );
}

/** Os cinco números editáveis direto na faixa de métricas do card. Já foi um
 * estado ("qual campo está em edição"), de quando o campo só virava input
 * depois de clicar e a barra de ações sumia enquanto durava a edição. Hoje os
 * campos são sempre editáveis e as ações sempre visíveis, então sobra só o
 * nome dos campos, usado por saveEdit/resetField. */
type MetricField = "credit" | "installment" | "quota" | "fee" | "term";

function ActiveProposalCard({
  p,
  busy,
  onSave,
  onGenerate,
  onDuplicate,
  onConfirm,
  onClear,
}: {
  p: ProposalDTO;
  busy: boolean;
  onSave: (fields: ProposalFields) => Promise<ProposalDTO | null>;
  onGenerate: () => void;
  onDuplicate: () => void;
  onConfirm: (kind: ConfirmKind) => void;
  onClear: () => void;
}) {
  const [savedProposal, setSavedProposal] = useState(p);
  const [creditInput, setCreditInput] = useState(p.credit.toFixed(2));
  const [installmentInput, setInstallmentInput] = useState(p.installment.toFixed(2));
  const [quotaInput, setQuotaInput] = useState(String(p.quotaCount));
  const [feeInput, setFeeInput] = useState(p.feePercent.toFixed(2));
  const [termInput, setTermInput] = useState(String(p.termMonths));
  const [editError, setEditError] = useState<string | null>(null);
  const [savedRecently, setSavedRecently] = useState(false);

  const actions = new Set<ProposalAction>(allowedProposalActions(savedProposal.status));
  const canInlineEdit = actions.has("edit");
  // Campo sempre editável, sem parecer um formulário: em repouso é só o
  // número (borda e fundo transparentes); a caixa aparece no hover e o anel
  // no foco. Substituiu o par botão-azul/input que trocava de forma ao
  // clicar — o fundo sky competia com o valor e dava a entender que o campo
  // estava destacado por algum motivo, não que era editável.
  const metricField =
    "w-full rounded border border-transparent bg-transparent px-1.5 py-0.5 text-left tabular-nums transition-colors " +
    "enabled:hover:border-neutral-200 enabled:hover:bg-neutral-50 " +
    "focus:border-brand/40 focus:bg-white focus:outline-none focus:ring-1 focus:ring-brand/20 " +
    "disabled:cursor-default " +
    "dark:enabled:hover:border-neutral-700 dark:enabled:hover:bg-neutral-800/50 dark:focus:bg-neutral-900";
  const draftCredit = Number(creditInput) || 0;
  const draftQuota = Number(quotaInput) || 0;
  const perQuota = creditPerQuota(draftCredit, draftQuota);
  const hasDocument = savedProposal.status !== "DRAFT" && savedProposal.status !== "CANCELLED";

  function resetField(field: MetricField) {
    if (field === "credit") setCreditInput(savedProposal.credit.toFixed(2));
    if (field === "installment") setInstallmentInput(savedProposal.installment.toFixed(2));
    if (field === "quota") setQuotaInput(String(savedProposal.quotaCount));
    if (field === "fee") setFeeInput(savedProposal.feePercent.toFixed(2));
    if (field === "term") setTermInput(String(savedProposal.termMonths));
    setEditError(null);
  }

  async function saveEdit(field: MetricField) {
    const parsed = parseProposalFields({
      credit: creditInput,
      installment: installmentInput,
      quotaCount: quotaInput,
      feePercent: feeInput,
      termMonths: termInput,
      description: savedProposal.description,
      displayName: savedProposal.displayName ?? "",
      coverIntro: savedProposal.coverIntro ?? "",
      coverDetails: savedProposal.coverDetails ?? "",
      coverImagePosition: savedProposal.coverImagePosition,
    });
    if (!parsed.ok) {
      setEditError(parsed.error);
      return;
    }
    setEditError(null);
    const previousProposal = savedProposal;
    setSavedProposal((current) => ({ ...current, ...parsed.value }));
    const saved = await onSave(parsed.value);
    if (saved) {
      setSavedProposal(saved);
      setCreditInput(saved.credit.toFixed(2));
      setInstallmentInput(saved.installment.toFixed(2));
      setQuotaInput(String(saved.quotaCount));
      setFeeInput(saved.feePercent.toFixed(2));
      setTermInput(String(saved.termMonths));
      setSavedRecently(true);
      window.setTimeout(() => setSavedRecently(false), 1800);
    } else {
      setSavedProposal(previousProposal);
    }
  }

  function fieldKeyDown(event: React.KeyboardEvent<HTMLInputElement>, field: MetricField) {
    if (event.key === "Enter") event.currentTarget.blur();
    if (event.key === "Escape") resetField(field);
  }

  return (
    <div className="rounded-lg border border-neutral-200/90 bg-white p-3.5 dark:border-neutral-800 dark:bg-neutral-900/80 shadow-2xs">
      {/* Topo do Card */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-neutral-900 dark:text-neutral-100 tabular-nums">Revisão {savedProposal.revision}</span>
          <span className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${STATUS_BADGE_STYLE[savedProposal.status]}`}>
            {PROPOSAL_STATUS_LABEL[savedProposal.status]}
          </span>
          {/* Tira o card inteiro da tela, em qualquer status — inclusive
              cancelada e enviada, onde os campos são só de leitura. Não apaga
              nada: a revisão continua no histórico logo abaixo, e o
              "Carregar proposta" de lá traz este card de volta. */}
          <button
            type="button"
            disabled={busy}
            onClick={onClear}
            title="Tira este card da tela — a revisão continua salva no histórico"
            className="btn-ghost btn-sm text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200"
          >
            <Eraser className="h-3.5 w-3.5" strokeWidth={2} />
            Limpar
          </button>
        </div>

        {/* Informação de Orientação em Tooltip/Badge discreta */}
        <div className="group relative flex items-center gap-1 text-[11px] text-neutral-400 dark:text-neutral-500 cursor-help">
          <span>{STATUS_GUIDANCE[savedProposal.status].title}</span>
          <HelpCircle className="h-3.5 w-3.5 text-neutral-400 group-hover:text-neutral-600 dark:group-hover:text-neutral-300 transition-colors" />
          <div className="pointer-events-none absolute right-0 top-full z-10 mt-1 hidden w-56 rounded-md bg-neutral-900 p-2 text-[11px] text-neutral-200 shadow-lg group-hover:block dark:bg-neutral-800 border border-neutral-700">
            {STATUS_GUIDANCE[savedProposal.status].detail}
          </div>
        </div>
      </div>

      {/* Faixa Única de Métricas (Metric Strip Horizontal) */}
      <div className="mt-3 grid grid-cols-2 sm:grid-cols-5 rounded-md border border-neutral-200/80 bg-neutral-50/80 dark:border-neutral-800 dark:bg-neutral-800/40 p-2.5 divide-y sm:divide-y-0 sm:divide-x divide-neutral-200 dark:divide-neutral-700/60">
        <div className="min-h-[60px] p-1 sm:px-2.5">
          <span className="block text-[11px] font-medium uppercase tracking-wider text-neutral-400 dark:text-neutral-500">Crédito</span>
          <CurrencyInput
            bare
            value={creditInput}
            onChange={setCreditInput}
            onBlur={() => saveEdit("credit")}
            onKeyDown={(event) => fieldKeyDown(event, "credit")}
            prefixClassName="text-[11px]"
            // paddingLeft inline, não classe: o CurrencyInput aplica pl-9 fixo
            // pensando no "R$" do tamanho padrão, e aqui ele é menor. Sobrepor
            // por classe exigiria a sintaxe de important do Tailwind 4
            // ("pl-6!"), que não aparece em nenhum outro ponto do projeto —
            // style inline sempre vence, sem depender da ordem do CSS gerado.
            style={{ paddingLeft: "1.65rem" }}
            className={`${metricField} mt-0.5 font-bold text-neutral-900 text-sm sm:text-base dark:text-neutral-100`}
          />
        </div>
        <div className="min-h-[60px] p-1 pt-2 sm:px-2.5 sm:pt-1">
          <span className="block text-[11px] font-medium uppercase tracking-wider text-neutral-400 dark:text-neutral-500">Parcela</span>
          <CurrencyInput
            bare
            value={installmentInput}
            onChange={setInstallmentInput}
            onBlur={() => saveEdit("installment")}
            onKeyDown={(event) => fieldKeyDown(event, "installment")}
            prefixClassName="text-[11px]"
            style={{ paddingLeft: "1.65rem" }}
            className={`${metricField} mt-0.5 font-bold text-neutral-900 text-sm sm:text-base dark:text-neutral-100`}
          />
        </div>
        <div className="min-h-[60px] p-1 pt-2 sm:px-2.5 sm:pt-1">
          <span className="block text-[11px] font-medium uppercase tracking-wider text-neutral-400 dark:text-neutral-500">Cotas</span>
          <div className="relative mt-0.5">
            <input
              inputMode="numeric"
              disabled={!canInlineEdit || busy}
              value={quotaInput}
              onChange={(event) => setQuotaInput(event.target.value.replace(/\D/g, "").slice(0, 3))}
              onBlur={() => saveEdit("quota")}
              onKeyDown={(event) => fieldKeyDown(event, "quota")}
              className={`${metricField} pr-8 font-medium text-neutral-800 text-sm sm:text-base dark:text-neutral-200`}
            />
            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-neutral-400">
              {draftQuota === 1 ? "cota" : "cotas"}
            </span>
          </div>
          {/* O valor por cota some quando não há cota informada — "R$ 0,00 por
              cota" não diz nada e só ocupa a linha. */}
          {draftQuota > 0 && (
            <span className="mt-0.5 block truncate px-1.5 text-[11px] text-neutral-400">
              {formatCurrency(perQuota)} cada
            </span>
          )}
        </div>
        <div className="min-h-[60px] p-1 pt-2 sm:px-2.5 sm:pt-1">
          <span className="block text-[11px] font-medium uppercase tracking-wider text-neutral-400 dark:text-neutral-500">Taxa</span>
          <div className="relative mt-0.5">
            <input
              inputMode="decimal"
              disabled={!canInlineEdit || busy}
              value={feeInput}
              onChange={(event) => setFeeInput(event.target.value.replace(/[^\d,.]/g, "").slice(0, 6))}
              onBlur={() => saveEdit("fee")}
              onKeyDown={(event) => fieldKeyDown(event, "fee")}
              className={`${metricField} pr-6 font-medium text-neutral-800 text-sm sm:text-base dark:text-neutral-200`}
            />
            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-neutral-400">%</span>
          </div>
        </div>
        <div className="min-h-[60px] p-1 pt-2 sm:px-2.5 sm:pt-1">
          <span className="block text-[11px] font-medium uppercase tracking-wider text-neutral-400 dark:text-neutral-500">Prazo</span>
          <div className="relative mt-0.5">
            <input
              inputMode="numeric"
              disabled={!canInlineEdit || busy}
              value={termInput}
              onChange={(event) => setTermInput(event.target.value.replace(/\D/g, "").slice(0, 3))}
              onBlur={() => saveEdit("term")}
              onKeyDown={(event) => fieldKeyDown(event, "term")}
              className={`${metricField} pr-11 font-medium text-neutral-800 text-sm sm:text-base dark:text-neutral-200`}
            />
            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-neutral-400">
              {Number(termInput) === 1 ? "mês" : "meses"}
            </span>
          </div>
        </div>
      </div>

      {editError && (
        <p className="mt-2 rounded-md border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-700 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-300">
          {editError}
        </p>
      )}

      {/* Meta Auditoria Resumida */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-400 dark:text-neutral-500">
        <span>Criada por {savedProposal.createdByName} em {fmtDate(savedProposal.createdAt)}</span>
        <div className="flex items-center gap-2">
          {busy && <span>Salvando...</span>}
          {!busy && savedRecently && <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400"><Check className="h-3 w-3" /> Salvo</span>}
          {savedProposal.generatedAt && <span>Gerada às {fmtDateTime(savedProposal.generatedAt).split(" ")[1]}</span>}
        </div>
      </div>

      {/* Barra de Ações Aprimorada */}
      {(actions.size > 0 || hasDocument) && (
        <div className="mt-3 pt-3 border-t border-neutral-100 dark:border-neutral-800/80 flex flex-wrap items-center justify-end gap-1.5">
          {busy && <Loader2 className="h-4 w-4 animate-spin text-neutral-400 mr-auto" strokeWidth={2.5} />}
          {/* As ações ficam SEMPRE visíveis. Elas sumiam enquanto um campo
              estava em edição, o que fazia sentido quando o campo só virava
              input depois de clicar: a edição era um estado à parte, com
              começo e fim. Com os campos sempre editáveis, bastava tocar num
              deles pra barra inteira desaparecer.
              O risco que o guard evitava (gerar documento com alteração não
              salva) continua coberto: clicar num botão tira o foco do campo,
              o blur dispara saveEdit antes do clique chegar, e `busy`
              desabilita os botões enquanto a gravação acontece. */}
          {actions.has("generate") && savedProposal.status === "DRAFT" && (
            <button type="button" disabled={busy} onClick={onGenerate} className="btn-primary btn-sm">
              <FileText className="h-3.5 w-3.5" strokeWidth={2} />
              Gerar documento
            </button>
          )}
          {hasDocument && (
            // ?guia=1 faz o painel da proposta abrir o modal de "próximo
            // passo" ao chegar (ver proposal-toolbar.tsx). Fica só neste
            // clique: quem abre a proposta por link direto, favorito ou F5
            // não leva a orientação junto — o painel apaga o parâmetro da URL
            // assim que a mostra.
            <Link href={`/propostas/${savedProposal.id}?guia=1`} className={savedProposal.status === "GENERATED" ? "btn-primary btn-sm" : "btn-secondary btn-sm"}>
              <ExternalLink className="h-3.5 w-3.5" strokeWidth={2} />
              Abrir documento
            </Link>
          )}
          {actions.has("send") && (
            <button type="button" disabled={busy} onClick={() => onConfirm("send")} className="btn-secondary btn-sm">
              <Send className="h-3.5 w-3.5" strokeWidth={2} />
              Marcar como enviada
            </button>
          )}
          {actions.has("accept") && (
            <button type="button" disabled={busy} onClick={() => onConfirm("accept")} className="btn-primary btn-sm">
              <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
              Aceitou
            </button>
          )}
          {actions.has("decline") && (
            <button type="button" disabled={busy} onClick={() => onConfirm("decline")} className="btn-secondary btn-sm">
              <X className="h-3.5 w-3.5" strokeWidth={2.5} />
              Não aceitou
            </button>
          )}
          {actions.has("redo") && (
            <button type="button" disabled={busy} onClick={() => onConfirm("redo")} className="btn-secondary btn-sm">
              <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} />
              Refazer
            </button>
          )}
          {actions.has("duplicate") && (
            <button type="button" disabled={busy} onClick={onDuplicate} className="btn-secondary btn-sm">
              <Copy className="h-3.5 w-3.5" strokeWidth={2} />
              Nova a partir desta
            </button>
          )}
          {actions.has("cancel") && (
            <button type="button" disabled={busy} onClick={() => onConfirm("cancel")} className="btn-ghost btn-sm text-neutral-400 hover:text-red-600">
              <Ban className="h-3.5 w-3.5" strokeWidth={2} />
              Cancelar
            </button>
          )}
          {actions.has("delete") && (
            <button type="button" disabled={busy} onClick={() => onConfirm("delete")} className="btn-ghost btn-sm text-red-500 hover:text-red-700">
              <Trash2 className="h-3.5 w-3.5" strokeWidth={2} />
              Apagar
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function PastRevisionRow({
  p,
  busy,
  onDuplicate,
  onLoad,
}: {
  p: ProposalDTO;
  busy: boolean;
  onDuplicate: () => void;
  /** Põe esta revisão no card de cima, no lugar do que estiver lá. */
  onLoad: () => void;
}) {
  const perQuota = creditPerQuota(p.credit, p.quotaCount);
  const hasDocument = p.status !== "DRAFT" && p.status !== "CANCELLED";

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-neutral-200/80 bg-neutral-50/60 px-3 py-2 text-xs dark:border-neutral-800 dark:bg-neutral-900/40">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-neutral-800 dark:text-neutral-200">Revisão {p.revision}</span>
        <span className="text-neutral-300 dark:text-neutral-700">·</span>
        <span className="font-medium text-neutral-700 dark:text-neutral-300 tabular-nums">{formatCurrency(p.credit)}</span>
        <span className="text-neutral-400 tabular-nums text-[11px]">({p.quotaCount}x {formatCurrency(perQuota)})</span>
        <span className="text-neutral-400 tabular-nums text-[11px]">Taxa {formatPercent(p.feePercent)}</span>
        <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${STATUS_BADGE_STYLE[p.status]}`}>
          {PROPOSAL_STATUS_LABEL[p.status]}
        </span>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <span className="text-[11px] text-neutral-400 hidden sm:inline">{fmtDate(p.createdAt)}</span>
        {hasDocument && (
          <Link href={`/propostas/${p.id}`} className="btn-secondary px-2.5 py-1 text-xs">
            <ExternalLink className="h-3 w-3" strokeWidth={2} />
            Ver PDF
          </Link>
        )}
        {/* Não é submit de formulário: não existe <form> aqui, e um
            type="submit" solto ou não faz nada ou dispara o form ancestral
            errado (foi o que causou o erro de hidratação no editor de
            scripts). O clique só troca qual revisão o card de cima mostra —
            os cinco campos remontam preenchidos com os números dela porque o
            `key` do ActiveProposalCard carrega o id. */}
        <button type="button" disabled={busy} onClick={onLoad} className="btn-secondary px-2.5 py-1 text-xs" title="Mostrar esta revisão no card acima">
          <Upload className="h-3 w-3" strokeWidth={2} />
          Carregar proposta
        </button>
        <button type="button" disabled={busy} onClick={onDuplicate} className="btn-ghost px-2 py-1 text-xs" title="Criar nova a partir desta revisão">
          <Copy className="h-3.5 w-3.5 text-neutral-400" strokeWidth={2} />
        </button>
      </div>
    </div>
  );
}
