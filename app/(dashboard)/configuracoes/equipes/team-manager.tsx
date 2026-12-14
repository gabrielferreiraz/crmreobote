"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2, Loader2, X, Users, Target } from "lucide-react";
import { Avatar } from "@/components/avatar";
import { Badge } from "@/components/badge";
import { EmptyState } from "@/components/empty-state";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Select } from "@/components/select";
import { Modal } from "@/components/modal";
import { CurrencyInput } from "@/components/currency-input";
import { ConsultantFunnelDisplay } from "@/components/consultant-funnel-display";
import { TeamFunnelSummary } from "@/components/team-funnel-summary";
import { requestJson } from "@/lib/client-request";
import { formatCurrency, formatCurrencyCompact } from "@/lib/format";
import type { ExpectationFunnel } from "@/lib/goals/funnel-calc";
import { aggregateFunnelEntries, type RealFunnelCounts } from "@/lib/goals/funnel-aggregate";

type FunnelEntry = {
  consultant: { id: string; name: string };
  goal: { targetValue: number; averageTicket: number } | null;
  expectation: ExpectationFunnel | null;
  real: RealFunnelCounts;
  businessDays: number;
  calendarBusinessDays: number;
  businessDaysOverride: number | null;
  overallAverageTicket: number | null;
};

type MemberInfo = {
  id: string;
  name: string;
  email: string;
  role: "OWNER" | "MANAGER" | "SUPERVISOR" | "MEMBER";
  teamId: string | null;
};

type Team = {
  id: string;
  name: string;
  leaderId: string | null;
  leader: { id: string; name: string } | null;
  managerId: string | null;
  manager: { id: string; name: string } | null;
  members: {
    id: string;
    userId: string;
    /** false = usuário inativo — aparece só na aba "Inativos" da equipe. */
    active: boolean;
    user: { id: string; name: string; email: string; photoUrl: string | null };
  }[];
};

export function TeamManager({
  initialTeams,
  members,
  inactiveMembers,
  isOwner,
  showAggregate,
}: {
  initialTeams: Team[];
  members: MemberInfo[];
  /** Usuários desativados — podem ser colocados numa equipe pela aba "Inativos" (não contam em nada). */
  inactiveMembers: MemberInfo[];
  isOwner: boolean;
  /** Dono/Gerente — pedido explícito: "ver o total de todas as equipes juntas, uma visão diferente". Supervisor não vê (só a própria equipe faz sentido pra ele). */
  showAggregate: boolean;
}) {
  const router = useRouter();
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [teamToDelete, setTeamToDelete] = useState<Team | null>(null);
  // Funil de Expectativa — uma chamada só pra todo mundo que aparece nesta
  // tela (o escopo de QUEM aparece já vem certo do servidor, via
  // lib/team-scope.ts); cada linha de membro abre um diálogo próprio pra
  // editar a meta DAQUELE consultor (ver GoalButton/GoalDialog abaixo).
  const [funnelEntries, setFunnelEntries] = useState<FunnelEntry[] | null>(null);

  async function loadFunnelEntries(signal?: AbortSignal) {
    const res = await requestJson<{ entries: FunnelEntry[] }>("/api/goals/consultant-funnel", { signal });
    if (signal?.aborted) return;
    if (res.ok) setFunnelEntries(res.data?.entries ?? []);
  }

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      await loadFunnelEntries(controller.signal);
    })();
    return () => controller.abort();
  }, []);

  const funnelByUserId = new Map((funnelEntries ?? []).map((e) => [e.consultant.id, e]));

  // Soma simples dos valores JÁ ARREDONDADOS de cada consultor (não
  // recalcula nada a partir de uma meta/ticket médio somados — cada um tem
  // sua própria conversão e arredondamento, somar os resultados finais é o
  // jeito certo de chegar no total da equipe/organização). Mesma função que
  // Relatórios usa, pra nunca ter duas contas divergentes do mesmo total.
  const aggregate = showAggregate && funnelEntries !== null ? aggregateFunnelEntries(funnelEntries) : null;

  const supervisors = members.filter((m) => m.role === "SUPERVISOR");
  const managers = members.filter((m) => m.role === "MANAGER");

  async function createTeam(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setCreating(true);
    setError(null);

    const res = await fetch("/api/teams", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: newName }),
    });

    setCreating(false);

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "Erro ao criar equipe");
      return;
    }

    setNewName("");
    router.refresh();
  }

  async function renameTeam(teamId: string, name: string) {
    const res = await requestJson(`/api/teams/${teamId}`, {
      method: "PATCH",
      json: { name },
    });
    if (res.ok) router.refresh();
  }

  async function setLeader(teamId: string, leaderId: string) {
    const res = await requestJson(`/api/teams/${teamId}`, {
      method: "PATCH",
      json: { leaderId: leaderId || null },
    });
    if (res.ok) router.refresh();
  }

  async function setManager(teamId: string, managerId: string) {
    const res = await requestJson(`/api/teams/${teamId}`, {
      method: "PATCH",
      json: { managerId: managerId || null },
    });
    if (res.ok) router.refresh();
  }

  async function assignMember(userId: string, teamId: string | null) {
    const res = await requestJson(`/api/org/members/${userId}`, {
      method: "PATCH",
      json: { teamId },
    });
    if (res.ok) router.refresh();
  }

  async function deleteTeam(teamId: string) {
    const res = await fetch(`/api/teams/${teamId}`, { method: "DELETE" });
    if (res.ok) router.refresh();
  }

  return (
    <div className="space-y-4">
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      {aggregate && (
        <TeamFunnelSummary
          totalTargetValue={aggregate.totalTargetValue}
          consultantsWithGoal={aggregate.consultantsWithGoal}
          totalConsultants={aggregate.totalConsultants}
          callsPerDayTotal={aggregate.callsPerDayTotal}
          expectation={aggregate.expectation}
          real={aggregate.real}
        />
      )}

      {initialTeams.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={Users}
            title={isOwner ? "Nenhuma equipe criada" : "Nenhuma equipe sua ainda"}
            description={
              isOwner
                ? "Crie a primeira equipe abaixo."
                : "Você só vê as equipes que lidera/gerencia — fale com o Dono se esperava ver alguma aqui."
            }
          />
        </div>
      ) : (
        // Grade de 2 colunas a partir de sm: — pedido explícito, "colocar
        // as equipes em grade, pelo menos 2 por linha" (era uma coluna só,
        // `space-y-3`). Mesmo breakpoint que o sub-grid Líder/Gerente
        // dentro de cada TeamCard já usa, consistente.
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {initialTeams.map((team) => (
            <TeamCard
              key={team.id}
              team={team}
              members={members}
              inactiveMembers={inactiveMembers}
              supervisors={supervisors}
              managers={managers}
              isOwner={isOwner}
              funnelByUserId={funnelByUserId}
              funnelsLoaded={funnelEntries !== null}
              onFunnelSaved={() => loadFunnelEntries()}
              onRename={renameTeam}
              onSetLeader={setLeader}
              onSetManager={setManager}
              onAssignMember={assignMember}
              onDelete={() => setTeamToDelete(team)}
            />
          ))}
        </div>
      )}

      {isOwner && (
        <form onSubmit={createTeam} className="flex flex-col gap-2 sm:flex-row">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Nova equipe"
            className="field-input flex-1"
          />
          <button type="submit" disabled={creating || !newName.trim()} className="btn-primary sm:w-auto">
            {creating ? (
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2.5} />
            ) : (
              <Plus className="h-4 w-4" strokeWidth={2.5} />
            )}
            Adicionar
          </button>
        </form>
      )}

      {teamToDelete && (
        <ConfirmDialog
          title={`Excluir a equipe "${teamToDelete.name}"?`}
          description="Os membros continuam na organização, só deixam de fazer parte da equipe."
          confirmLabel="Excluir"
          onClose={() => setTeamToDelete(null)}
          onConfirm={async () => {
            await deleteTeam(teamToDelete.id);
            setTeamToDelete(null);
          }}
        />
      )}
    </div>
  );
}

function TeamCard({
  team,
  members,
  inactiveMembers,
  supervisors,
  managers,
  isOwner,
  funnelByUserId,
  funnelsLoaded,
  onFunnelSaved,
  onRename,
  onSetLeader,
  onSetManager,
  onAssignMember,
  onDelete,
}: {
  team: Team;
  members: MemberInfo[];
  inactiveMembers: MemberInfo[];
  supervisors: MemberInfo[];
  managers: MemberInfo[];
  isOwner: boolean;
  funnelByUserId: Map<string, FunnelEntry>;
  funnelsLoaded: boolean;
  onFunnelSaved: () => void;
  onRename: (teamId: string, name: string) => void;
  onSetLeader: (teamId: string, leaderId: string) => void;
  onSetManager: (teamId: string, managerId: string) => void;
  onAssignMember: (userId: string, teamId: string | null) => void;
  onDelete: () => void;
}) {
  const [name, setName] = useState(team.name);
  const [addMemberId, setAddMemberId] = useState("");
  const [goalUserId, setGoalUserId] = useState<string | null>(null);

  const [tab, setTab] = useState<"active" | "inactive">("active");

  const activeMembers = team.members.filter((m) => m.active);
  const inactiveInTeam = team.members.filter((m) => !m.active);
  const showingInactive = tab === "inactive";
  const shownMembers = showingInactive ? inactiveInTeam : activeMembers;
  const availableToAdd = (showingInactive ? inactiveMembers : members).filter((m) => m.teamId !== team.id);

  return (
    <div className="card space-y-4 p-4">
      <div className="flex items-center gap-2">
        <input
          value={name}
          disabled={!isOwner}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => {
            if (name.trim() && name !== team.name) onRename(team.id, name.trim());
          }}
          className="min-w-0 flex-1 truncate rounded-md bg-transparent px-1.5 py-1 text-base font-semibold text-neutral-900 outline-none transition-colors hover:bg-neutral-50 focus:bg-neutral-50 disabled:hover:bg-transparent dark:text-neutral-100 dark:hover:bg-neutral-800/60 dark:focus:bg-neutral-800/60"
        />
        <Badge tone="neutral" size="sm" className="shrink-0">
          {activeMembers.length} {activeMembers.length === 1 ? "membro" : "membros"}
        </Badge>
        {isOwner && (
          <button
            onClick={onDelete}
            className="icon-btn shrink-0 hover:text-red-600 dark:hover:text-red-400"
            title="Excluir equipe"
          >
            <Trash2 className="h-4 w-4" strokeWidth={2} />
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <p className="text-xs font-medium tracking-wide text-neutral-400 uppercase dark:text-neutral-500">Líder</p>
          {isOwner ? (
            <Select
              value={team.leaderId ?? ""}
              onChange={(v) => onSetLeader(team.id, v)}
              className="w-full py-1.5 text-xs"
              options={[
                { value: "", label: "Nenhum líder" },
                ...supervisors.map((s) => ({ value: s.id, label: s.name })),
              ]}
            />
          ) : (
            <p>
              <Badge tone="accent">{team.leader?.name ?? "Nenhum líder"}</Badge>
            </p>
          )}
        </div>

        <div className="space-y-1">
          <p className="text-xs font-medium tracking-wide text-neutral-400 uppercase dark:text-neutral-500">Gerente</p>
          {isOwner ? (
            <Select
              value={team.managerId ?? ""}
              onChange={(v) => onSetManager(team.id, v)}
              className="w-full py-1.5 text-xs"
              options={[
                { value: "", label: "Nenhum gerente" },
                ...managers.map((m) => ({ value: m.id, label: m.name })),
              ]}
            />
          ) : (
            <p>
              <Badge tone="neutral">{team.manager?.name ?? "Nenhum gerente"}</Badge>
            </p>
          )}
        </div>
      </div>

      <div className="space-y-1.5 border-t border-neutral-100 pt-3 dark:border-neutral-800">
        <p className="text-xs font-medium tracking-wide text-neutral-400 uppercase dark:text-neutral-500">Membros</p>
        <div className="flex gap-1 rounded-lg bg-neutral-100 p-0.5 dark:bg-neutral-800/70" role="tablist">
          {(
            [
              { key: "active", label: "Ativos", count: activeMembers.length },
              { key: "inactive", label: "Inativos", count: inactiveInTeam.length },
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => {
                setTab(t.key);
                setAddMemberId("");
              }}
              className={`flex-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                tab === t.key
                  ? "bg-white text-neutral-900 shadow-sm dark:bg-neutral-700 dark:text-neutral-50"
                  : "text-neutral-500 hover:text-neutral-700 dark:text-neutral-400 dark:hover:text-neutral-200"
              }`}
            >
              {t.label} <span className="tabular-nums opacity-70">({t.count})</span>
            </button>
          ))}
        </div>
        {shownMembers.length === 0 && (
          <p className="text-xs text-neutral-400 dark:text-neutral-500">
            {showingInactive ? "Nenhum usuário inativo nesta equipe." : "Nenhum membro nesta equipe ainda."}
          </p>
        )}
        <div className="space-y-0.5">
          {shownMembers.map((m) => (
            <div
              key={m.id}
              // flex-wrap (não nowrap): em tela estreita, avatar+nome
              // preenchem a 1ª linha e os selos (Líder/Gerente/Meta) +
              // remover descem pra 2ª linha sozinhos, em vez de espremer
              // tudo numa linha só até o nome virar 2 letras truncadas.
              className="group flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-1.5 py-1.5 text-sm transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-800/50 sm:py-1"
            >
              <Avatar name={m.user.name} src={m.user.photoUrl} size="xs" />
              <span
                className={`min-w-0 flex-1 truncate ${
                  m.active ? "text-neutral-800 dark:text-neutral-200" : "text-neutral-500 dark:text-neutral-400"
                }`}
              >
                {m.user.name}
              </span>
              {!m.active && (
                <Badge tone="neutral" size="sm">
                  Inativo
                </Badge>
              )}
              {m.user.id === team.leaderId && (
                <Badge tone="accent" size="sm">
                  Líder
                </Badge>
              )}
              {m.user.id === team.managerId && (
                <Badge tone="neutral" size="sm">
                  Gerente
                </Badge>
              )}
              {(() => {
                // /api/goals/consultant-funnel só traz UMA entrada por
                // consultor que está DENTRO do escopo de quem pede (ver
                // lib/goals/consultant-funnel.ts, getManagedConsultants) —
                // então `!funnelByUserId.has(...)` depois de carregado
                // significa, com certeza, "este membro está fora da MINHA
                // equipe" (ex.: Supervisor vendo o card de outra equipe).
                // Nesse caso nem mostra o botão: ele nunca conseguiria
                // salvar mesmo (o servidor já barra), e deixar clicável só
                // confundia — parecia "sem meta ainda" quando na verdade é
                // "você não tem acesso a isso".
                if (!m.active) return null;
                if (funnelsLoaded && !funnelByUserId.has(m.user.id)) return null;

                const memberGoal = funnelByUserId.get(m.user.id)?.goal;
                return (
                  <button
                    onClick={() => setGoalUserId(m.user.id)}
                    disabled={!funnelsLoaded}
                    className={`goal-badge inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap transition-colors disabled:opacity-50 ${
                      memberGoal
                        ? "bg-brand/15 text-brand hover:bg-brand/25 dark:bg-brand/20 dark:hover:bg-brand/30"
                        : "border border-dashed border-neutral-300 text-neutral-400 hover:border-neutral-400 hover:text-neutral-600 dark:border-neutral-700 dark:text-neutral-500 dark:hover:border-neutral-600 dark:hover:text-neutral-300"
                    }`}
                    aria-label={memberGoal ? "Ver/editar Funil de Expectativa" : "Definir Funil de Expectativa"}
                    title={memberGoal ? "Ver/editar Funil de Expectativa" : "Definir Funil de Expectativa"}
                  >
                    <Target className="h-3 w-3 shrink-0" strokeWidth={2} />
                    {memberGoal ? formatCurrencyCompact(memberGoal.targetValue) : "Meta"}
                  </button>
                );
              })()}
              {isOwner && (
                <button
                  onClick={() => onAssignMember(m.user.id, null)}
                  className="icon-btn shrink-0 opacity-0 group-hover:opacity-100 coarse:opacity-100 hover:text-red-600 dark:hover:text-red-400"
                  aria-label="Remover da equipe"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={2} />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {isOwner && availableToAdd.length > 0 && (
        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="min-w-0 flex-1">
            <Select
              value={addMemberId}
              onChange={setAddMemberId}
              className="w-full py-1.5 text-xs"
              options={[
                { value: "", label: showingInactive ? "Adicionar usuário inativo..." : "Adicionar membro..." },
                ...availableToAdd.map((m) => ({
                  value: m.id,
                  label: `${m.name}${m.teamId ? " (troca de equipe)" : ""}`,
                })),
              ]}
            />
          </div>
          <button
            disabled={!addMemberId}
            onClick={() => {
              onAssignMember(addMemberId, team.id);
              setAddMemberId("");
            }}
            className="btn-secondary shrink-0 py-1.5 text-xs sm:w-auto"
          >
            Adicionar
          </button>
        </div>
      )}

      {goalUserId &&
        (() => {
          const goalMember = activeMembers.find((m) => m.user.id === goalUserId);
          if (!goalMember) return null;
          return (
            <GoalDialog
              userName={goalMember.user.name}
              entry={funnelByUserId.get(goalUserId) ?? null}
              onClose={() => setGoalUserId(null)}
              onSaved={() => {
                setGoalUserId(null);
                onFunnelSaved();
              }}
              userId={goalUserId}
            />
          );
        })()}
    </div>
  );
}

function GoalDialog({
  userId,
  userName,
  entry,
  onClose,
  onSaved,
}: {
  userId: string;
  userName: string;
  entry: FunnelEntry | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [targetValue, setTargetValue] = useState(entry?.goal ? String(entry.goal.targetValue) : "");
  const [averageTicket, setAverageTicket] = useState(entry?.goal ? String(entry.goal.averageTicket) : "");
  // Pré-preenchido com o valor EFETIVO (já considera um ajuste salvo
  // anteriormente, se houver) — editável livremente; o calendário puro
  // (`entry.calendarBusinessDays`) só aparece como dica ao lado.
  const [businessDaysInput, setBusinessDaysInput] = useState(String(entry?.businessDays ?? 22));
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedValue = targetValue ? Number(targetValue) : NaN;
  const parsedTicket = averageTicket ? Number(averageTicket) : NaN;
  const parsedBusinessDays = businessDaysInput ? Number(businessDaysInput) : NaN;
  const canSave =
    Number.isFinite(parsedValue) &&
    parsedValue > 0 &&
    Number.isFinite(parsedTicket) &&
    parsedTicket > 0 &&
    Number.isInteger(parsedBusinessDays) &&
    parsedBusinessDays >= 0 &&
    parsedBusinessDays <= 31;
  const calendarBusinessDays = entry?.calendarBusinessDays ?? 22;
  // Só manda o ajuste pro servidor quando é DE FATO diferente do calendário
  // — digitar de volta o mesmo número do calendário (ex.: depois de uma
  // férias, "limpar" manualmente) já limpa o ajuste salvo sozinho, sem
  // precisar de um botão separado pra isso.
  const businessDaysOverrideToSave = parsedBusinessDays === calendarBusinessDays ? null : parsedBusinessDays;

  async function save() {
    setSaving(true);
    setError(null);
    const res = await requestJson("/api/goals/consultant-funnel", {
      method: "PUT",
      json: {
        userIds: [userId],
        targetValue: parsedValue,
        averageTicket: parsedTicket,
        businessDaysOverride: businessDaysOverrideToSave,
      },
    });
    setSaving(false);
    if (!res.ok) {
      setError(res.error ?? "Erro ao salvar meta");
      return;
    }
    onSaved();
  }

  async function clearGoal() {
    setClearing(true);
    setError(null);
    const res = await requestJson("/api/goals/consultant-funnel", {
      method: "DELETE",
      json: { userIds: [userId] },
    });
    setClearing(false);
    setConfirmClear(false);
    if (!res.ok) {
      setError(res.error ?? "Erro ao limpar meta");
      return;
    }
    onSaved();
  }

  return (
    <Modal onClose={onClose} maxWidth="max-w-5xl" mobileSheet>
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-neutral-100 dark:bg-neutral-800">
          <Target className="h-5 w-5 text-neutral-500 dark:text-neutral-400" strokeWidth={2} />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium tracking-wide text-neutral-400 uppercase dark:text-neutral-500">
            Funil de Expectativa
          </p>
          <h2 className="truncate text-xl font-semibold text-neutral-900 dark:text-neutral-100">{userName}</h2>
        </div>
        {/* Fecha SEM gravar nada — pedido explícito: precisa dar pra sair do
            painel sem salvar, separado de "Limpar meta" (que grava a
            ausência de meta de propósito, ex.: consultor de férias). */}
        <button type="button" onClick={onClose} className="icon-btn shrink-0" aria-label="Fechar">
          <X className="h-4 w-4" strokeWidth={2} />
        </button>
      </div>

      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <div className="space-y-1">
          <label className="field-label">Valor total do mês</label>
          <CurrencyInput value={targetValue} onChange={setTargetValue} className="w-full" />
        </div>
        <div className="space-y-1">
          <label className="field-label">Ticket médio</label>
          <CurrencyInput value={averageTicket} onChange={setAverageTicket} className="w-full" />
        </div>
        <button type="button" disabled={!canSave || saving} onClick={save} className="btn-primary shrink-0">
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2.5} />}
          Salvar
        </button>
      </div>

      {/* Sugestão calculada (média real de TODAS as vendas ganhas dele,
          desde sempre) — só um atalho pra preencher o campo acima; o
          Supervisor decide se usa ou digita outro valor. Não aparece se
          o campo já tem exatamente esse valor (nada pra sugerir). */}
      {entry?.overallAverageTicket != null && averageTicket !== String(Math.round(entry.overallAverageTicket * 100) / 100) && (
        <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">
          Ticket médio histórico deste consultor (todas as vendas ganhas):{" "}
          <span className="font-medium text-neutral-700 dark:text-neutral-200">
            {formatCurrency(entry.overallAverageTicket)}
          </span>
          {" — "}
          <button
            type="button"
            onClick={() => setAverageTicket(String(Math.round(entry.overallAverageTicket! * 100) / 100))}
            className="font-medium text-neutral-600 underline decoration-neutral-300 underline-offset-2 hover:text-neutral-900 dark:text-neutral-300 dark:decoration-neutral-600 dark:hover:text-neutral-50"
          >
            usar como ticket médio
          </button>
        </p>
      )}

      {/* Editável — pedido explícito: consultor de férias (ou a empresa
          inteira) tem menos dias úteis de verdade naquele mês do que o
          calendário sozinho calcularia. Digitar de volta o valor do
          calendário volta pro automático sozinho (ver businessDaysOverrideToSave acima). */}
      <div className="mt-3 flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <label className="field-label">Dias úteis do mês (editável)</label>
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={31}
            value={businessDaysInput}
            onChange={(e) => setBusinessDaysInput(e.target.value)}
            className="field-input w-28"
          />
        </div>
        <p className="pb-2 text-xs text-neutral-400 dark:text-neutral-500">
          O calendário normal (segunda a sexta) deste mês é {calendarBusinessDays}
          {entry?.businessDaysOverride != null ? " — ajustado manualmente" : ""}. Reduza aqui se o consultor (ou a empresa
          inteira) vai tirar férias neste mês.
        </p>
        {businessDaysInput !== String(calendarBusinessDays) && (
          <button
            type="button"
            onClick={() => setBusinessDaysInput(String(calendarBusinessDays))}
            className="pb-2 text-xs font-medium text-neutral-500 underline decoration-neutral-300 underline-offset-2 hover:text-neutral-700 dark:text-neutral-400 dark:decoration-neutral-600 dark:hover:text-neutral-200"
          >
            Usar automático ({calendarBusinessDays})
          </button>
        )}
      </div>

      <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        {/* Só faz sentido quando JÁ existe meta salva pra este mês — limpar
            quem já está limpo não é uma ação de verdade. */}
        {entry?.goal && (
          <button
            type="button"
            onClick={() => setConfirmClear(true)}
            disabled={clearing}
            className="ml-auto text-xs font-medium text-neutral-400 underline decoration-neutral-300 underline-offset-2 hover:text-red-600 hover:decoration-red-400 disabled:opacity-50 dark:text-neutral-500 dark:decoration-neutral-600 dark:hover:text-red-400"
          >
            Limpar meta deste mês
          </button>
        )}
      </div>

      <div className="mt-6 border-t border-neutral-100 pt-5 dark:border-neutral-800">
        <ConsultantFunnelDisplay
          goal={entry?.goal ?? null}
          expectation={entry?.expectation ?? null}
          real={entry?.real ?? { sales: 0, hotDeals: 0, visits: 0, calls: 0 }}
          businessDays={entry?.businessDays ?? 22}
        />
      </div>

      {confirmClear && (
        <ConfirmDialog
          title={`Limpar a meta de ${userName}?`}
          description="Remove o valor total e o ticket médio definidos pra este mês — fica sem meta até alguém definir outra. Não afeta meses anteriores."
          confirmLabel="Limpar meta"
          onClose={() => setConfirmClear(false)}
          onConfirm={clearGoal}
        />
      )}
    </Modal>
  );
}
