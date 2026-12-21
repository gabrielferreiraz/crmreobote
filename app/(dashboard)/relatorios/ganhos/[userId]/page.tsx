import { redirect } from "next/navigation";
import { buildQuickRanges } from "@/lib/date-ranges";

/** Endereço antigo desta tela: leva pro novo com o mesmo consultor, período e funil. */
export default async function GanhosDaPessoaPage({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<{ periodo?: string | string[]; funil?: string | string[] }>;
}) {
  const { userId } = await params;
  const { periodo, funil } = await searchParams;
  const next = new URLSearchParams({ consultor: userId });
  const quick = buildQuickRanges().find((q) => q.key === periodo);
  if (quick) next.set("periodo", quick.range().from.slice(0, quick.key === "this-year" ? 4 : 7));
  if (typeof funil === "string" && funil) next.set("funil", funil);
  redirect(`/relatorios/ganhos?${next}`);
}
