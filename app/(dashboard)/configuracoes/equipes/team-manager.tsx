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
import { requestJson } from "@/lib/client-request";
import { formatCurrencyCompact } from "@/lib/format";
import type { ExpectationFunnel } from "@/lib/goals/funnel-calc";
import type { RealFunnelCounts } from "@/lib/goals/consultant-funnel";

type FunnelEntry = {
  consultant: { id: string; name: string };
  goal: { targetValue: number; averageTicket: number } | null;
  expectation: ExpectationFunnel | null;
  real: RealFunnelCounts;
  businessDays: number;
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
    user: { id: string; name: string; email: string; photoUrl: string | null };
  }[];
};

export function TeamManager({
  initialTeams,
  members,
  isOwner,
}: {
  initialTeams: Team[];
  members: MemberInfo[];
  isOwner: boolean;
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

      {initialTeams.length === 0 ? (
        <div className="card">
          <EmptyState icon={Users} title="Nenhuma equipe criada" description="Crie a primeira equipe abaixo." />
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
        <form onSubmit={createTeam} className="flex gap-2">
          <input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Nova equipe"
            className="field-input flex-1"
          />
          <button type="submit" disabled={creating || !newName.trim()} className="btn-primary">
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

  const availableToAdd = members.filter((m) => m.teamId !== team.id);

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
          {team.members.length} {team.members.length === 1 ? "membro" : "membros"}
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
        {team.members.length === 0 && (
          <p className="text-xs text-neutral-400 dark:text-neutral-500">Nenhum membro nesta equipe ainda.</p>
        )}
        <div className="space-y-0.5">
          {team.members.map((m) => (
            <div
              key={m.id}
              className="group flex items-center gap-2 rounded-md px-1.5 py-1 text-sm transition-colors hover:bg-neutral-50 dark:hover:bg-neutral-800/50"
            >
              <Avatar name={m.user.name} src={m.user.photoUrl} size="xs" />
              <span className="min-w-0 flex-1 truncate text-neutral-800 dark:text-neutral-200">{m.user.name}</span>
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
                const memberGoal = funnelByUserId.get(m.user.id)?.goal;
                return (
                  <button
                    onClick={() => setGoalUserId(m.user.id)}
                    disabled={!funnelsLoaded}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap transition-colors disabled:opacity-50 ${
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
        <div className="flex gap-2">
          <div className="min-w-0 flex-1">
            <Select
              value={addMemberId}
              onChange={setAddMemberId}
              className="w-full py-1.5 text-xs"
              options={[
                { value: "", label: "Adicionar membro..." },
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
            className="btn-secondary shrink-0 py-1.5 text-xs"
          >
            Adicionar
          </button>
        </div>
      )}

      {goalUserId &&
        (() => {
          const goalMember = team.members.find((m) => m.user.id === goalUserId);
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
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedValue = targetValue ? Number(targetValue) : NaN;
  const parsedTicket = averageTicket ? Number(averageTicket) : NaN;
  const canSave = Number.isFinite(parsedValue) && parsedValue > 0 && Number.isFinite(parsedTicket) && parsedTicket > 0;

  async function save() {
    setSaving(true);
    setError(null);
    const res = await requestJson("/api/goals/consultant-funnel", {
      method: "PUT",
      json: { userIds: [userId], targetValue: parsedValue, averageTicket: parsedTicket },
    });
    setSaving(false);
    if (!res.ok) {
      setError(res.error ?? "Erro ao salvar meta");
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
        <div className="min-w-0">
          <p className="text-xs font-medium tracking-wide text-neutral-400 uppercase dark:text-neutral-500">
            Funil de Expectativa
          </p>
          <h2 className="truncate text-xl font-semibold text-neutral-900 dark:text-neutral-100">{userName}</h2>
        </div>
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
      {error && <p className="mt-2 text-sm text-red-600 dark:text-red-400">{error}</p>}

      <div className="mt-6 border-t border-neutral-100 pt-5 dark:border-neutral-800">
        <ConsultantFunnelDisplay
          goal={entry?.goal ?? null}
          expectation={entry?.expectation ?? null}
          real={entry?.real ?? { sales: 0, hotDeals: 0, visits: 0, calls: 0 }}
          businessDays={entry?.businessDays ?? 22}
        />
      </div>
    </Modal>
  );
}
