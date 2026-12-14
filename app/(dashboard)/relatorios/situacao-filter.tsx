"use client";

import { useRouter, usePathname, useSearchParams } from "next/navigation";
import { Select } from "@/components/select";

/**
 * Filtro "Situação" — ?situacao=todos|ativos|inativos. Deixa puxar equipe/
 * consultor INCLUINDO quem foi desativado mas continua vinculado à equipe
 * (desativar nunca tira ninguém da equipe), ou só um dos dois grupos. Vazio =
 * comportamento de sempre (nada muda pra quem não mexe no filtro). Só vale na
 * URL: não é lembrado entre visitas, pra ninguém esquecer o recorte ligado.
 */
export function SituacaoFilter() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const raw = searchParams.get("situacao");
  const current = raw === "todos" || raw === "ativos" || raw === "inativos" ? raw : "";

  function apply(value: string) {
    const params = new URLSearchParams(searchParams.toString());
    if (value) params.set("situacao", value);
    else params.delete("situacao");
    const qs = params.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
  }

  return (
    <Select
      value={current}
      onChange={apply}
      className="w-full sm:w-44"
      options={[
        { value: "", label: "Situação: padrão" },
        { value: "todos", label: "Ativos e inativos" },
        { value: "ativos", label: "Só ativos" },
        { value: "inativos", label: "Só inativos" },
      ]}
    />
  );
}
