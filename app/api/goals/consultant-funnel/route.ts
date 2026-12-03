import { NextResponse } from "next/server";
import { requireRole } from "@/lib/require-role";
import { runWithTenant } from "@/lib/tenant-context";
import { readJsonObjectOrError } from "@/lib/read-body";
import {
  listConsultantFunnels,
  isConsultantInScope,
  setConsultantFunnelGoals,
  clearConsultantFunnelGoals,
} from "@/lib/goals/consultant-funnel";

export const dynamic = "force-dynamic";

/** Lista os consultores no escopo de quem pede, com a meta do mês corrente (se existir) e o funil real. Só Supervisor/Gerente/Dono — ver lib/team-scope.ts pro escopo de cada papel. */
export async function GET() {
  const access = await requireRole(["OWNER", "MANAGER", "SUPERVISOR"]);
  if (!access.ok) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });

  return runWithTenant(access.organizationId, async () => {
    const entries = await listConsultantFunnels(access.organizationId, access.userId, access.role);
    return NextResponse.json({ entries });
  });
}

/**
 * Define a meta (valor + ticket médio) de um ou vários consultores de uma
 * vez — `userIds` com mais de um id é o modo "aplicar em lote" pedido pelo
 * usuário. Cada id é conferido contra o escopo de quem chama ANTES de
 * gravar (nunca confia só na tela) — um Supervisor não consegue definir
 * meta de consultor de outro time só trocando o id na requisição.
 */
export async function PUT(req: Request) {
  const body = await readJsonObjectOrError(req);
  if (body instanceof NextResponse) return body;
  const { userIds, targetValue, averageTicket, businessDaysOverride } = body as {
    userIds?: unknown;
    targetValue?: number;
    averageTicket?: number;
    /** undefined = não mexe no ajuste atual; null = limpa (volta ao calendário); número = fixa. */
    businessDaysOverride?: number | null;
  };

  const access = await requireRole(["OWNER", "MANAGER", "SUPERVISOR"]);
  if (!access.ok) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });

  if (!Array.isArray(userIds) || userIds.length === 0 || !userIds.every((id) => typeof id === "string")) {
    return NextResponse.json({ error: "Selecione ao menos um consultor" }, { status: 400 });
  }
  if (typeof targetValue !== "number" || !Number.isFinite(targetValue) || targetValue <= 0) {
    return NextResponse.json({ error: "Valor total inválido" }, { status: 400 });
  }
  if (typeof averageTicket !== "number" || !Number.isFinite(averageTicket) || averageTicket <= 0) {
    return NextResponse.json({ error: "Ticket médio inválido" }, { status: 400 });
  }
  if (
    businessDaysOverride !== undefined &&
    businessDaysOverride !== null &&
    (typeof businessDaysOverride !== "number" || !Number.isInteger(businessDaysOverride) || businessDaysOverride < 0 || businessDaysOverride > 31)
  ) {
    return NextResponse.json({ error: "Dias úteis inválido" }, { status: 400 });
  }

  return runWithTenant(access.organizationId, async () => {
    for (const userId of userIds as string[]) {
      const inScope = await isConsultantInScope(access.organizationId, access.userId, access.role, userId);
      if (!inScope) {
        return NextResponse.json({ error: "Um dos consultores selecionados está fora do seu escopo" }, { status: 403 });
      }
    }

    await setConsultantFunnelGoals(
      access.organizationId,
      access.userId,
      userIds as string[],
      targetValue,
      averageTicket,
      businessDaysOverride,
    );

    return NextResponse.json({ ok: true });
  });
}

/**
 * Limpa a meta do mês corrente ("deixar sem meta", ex.: consultor de
 * férias) — pedido explícito: precisa dar pra sair do painel SEM gravar
 * nada (botão Fechar, separado deste) E dar pra apagar uma meta que já
 * existia, não só sobrescrever com outro valor. Mesma conferência de
 * escopo do PUT acima.
 */
export async function DELETE(req: Request) {
  const body = await readJsonObjectOrError(req);
  if (body instanceof NextResponse) return body;
  const { userIds } = body as { userIds?: unknown };

  const access = await requireRole(["OWNER", "MANAGER", "SUPERVISOR"]);
  if (!access.ok) return NextResponse.json({ error: "Sem permissão" }, { status: 403 });

  if (!Array.isArray(userIds) || userIds.length === 0 || !userIds.every((id) => typeof id === "string")) {
    return NextResponse.json({ error: "Selecione ao menos um consultor" }, { status: 400 });
  }

  return runWithTenant(access.organizationId, async () => {
    for (const userId of userIds as string[]) {
      const inScope = await isConsultantInScope(access.organizationId, access.userId, access.role, userId);
      if (!inScope) {
        return NextResponse.json({ error: "Um dos consultores selecionados está fora do seu escopo" }, { status: 403 });
      }
    }

    await clearConsultantFunnelGoals(access.organizationId, userIds as string[]);

    return NextResponse.json({ ok: true });
  });
}
