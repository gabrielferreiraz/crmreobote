import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { Lock } from "lucide-react";
import { auth } from "@/lib/auth";
import { runWithTenant } from "@/lib/tenant-context";
import { loadDealView } from "@/lib/deals/deal-view";
import { EmptyState } from "@/components/empty-state";
import { DealDetail } from "./deal-detail";

/**
 * Antes, um negócio fora do escopo (não é seu, nem compartilhado) dava 404
 * puro — nenhuma informação, nem pra quem pedir o lead de volta. Esta versão
 * enxuta mostra só o nome do negócio/cliente e quem é o responsável — NADA de
 * atividades, tarefas, valores, propostas ou qualquer outro dado do negócio.
 */
function DealOwnershipStub({ dealName, contactName, ownerName }: { dealName: string; contactName: string; ownerName: string }) {
  return (
    <div className="card py-4">
      <EmptyState
        icon={Lock}
        title={dealName}
        description={`Negócio de ${contactName}, responsável: ${ownerName}. Você não tem acesso ao histórico (atividades, tarefas, valores) deste negócio.`}
        action={
          <Link href="/" className="btn-secondary">
            Voltar ao início
          </Link>
        }
      />
    </div>
  );
}

export default async function DealPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  const organizationId = session!.user.organizationId!;
  const { id } = await params;

  return runWithTenant(organizationId, async () => {
    // Mesma carga do painel lateral do Kanban expandido (ver lib/deals/deal-view.ts).
    const result = await loadDealView(
      { organizationId, userId: session!.user.id, role: session!.user.role },
      id,
      { withNeighbors: true },
    );

    if (result.kind === "not-found") notFound();
    if (result.kind === "redirect") redirect(result.to);
    if (result.kind === "restricted") {
      return <DealOwnershipStub dealName={result.dealName} contactName={result.contactName} ownerName={result.ownerName} />;
    }

    return (
      <Suspense fallback={null}>
        {/* Trocar de negócio pelas setas zera nota digitada, abas e janelas abertas. */}
        <DealDetail key={result.props.deal.id} {...result.props} />
      </Suspense>
    );
  });
}
