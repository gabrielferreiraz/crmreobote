"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { isRhAllowedPath } from "@/lib/areas";

/**
 * Telas que já implementam a própria rolagem interna completa, de ponta a
 * ponta (cada painel — lista, kanban, chat — com seu próprio scroll, numa
 * altura travada em h-full/min-h-0 até aqui em cima). Pra essas, deixar o
 * <main> tentar rolar TAMBÉM é redundante na melhor das hipóteses — e na
 * pior, com tantas camadas de flexbox empilhadas (layout > sub-nav > página
 * > painel > lista), sobra sempre um resto de poucos pixels de
 * arredondamento entre uma camada e outra que É overflow de verdade, e isso
 * já bastava pra <main> ativar sua própria barra e a "página inteira" se
 * mexer por cima do que devia ser um app de tela fixa (ver conversa que
 * motivou isso, na tela de WhatsApp → Conversas).
 *
 * Correndo atrás de qual exata camada estava com aquele resto de pixel a
 * mais era caça alta e frágil (qualquer ajuste futuro de padding/gap podia
 * reintroduzir o mesmo sintoma); mais robusto é <main> simplesmente nunca
 * rolar nessas rotas — o filho h-full já preenche o espaço certo sozinho, e
 * qualquer resto de arredondamento vira `overflow-hidden` (invisível) em vez
 * de virar uma barra de rolagem visível.
 */
// /clientes entrou aqui em 09/2026: a lista de Contatos cresceu (Por página
// até 1000, `PAGE_SIZE_OPTIONS` em contacts-table.tsx) e a rolagem passou a
// ser da PÁGINA inteira, não da tabela — selecionar tudo, rolar a lista
// inteira até achar "Próxima página" lá embaixo, trocar de página e ter que
// rolar de volta pro topo pra achar "Selecionar todos" de novo (relatado
// pelo usuário). Mesmo tratamento que o Pipeline já tinha: cabeçalho da
// tabela fica sticky e a paginação vira rodapé fixo (ver contacts-table.tsx),
// os dois sempre à vista, sem depender do tamanho da lista.
const APP_SHELL_ROUTES = ["/whatsapp/conversas", "/whatsapp/central", "/processos", "/pipeline", "/clientes"];

// Pipeline é um quadro Kanban de colunas de largura fixa que rolam na
// horizontal — o teto de 1500px (bom pra texto/formulário não esticar
// demais) só cortava colunas inteiras pra dentro do scroll horizontal à toa
// em monitor largo, sobrando uma faixa vazia enorme do lado. Sem teto aqui,
// a fileira de colunas usa a largura de verdade disponível (px-4 lg:px-8 no
// <main>, abaixo, já dá a moldura responsiva das bordas). Conversas segue a
// mesma estrutura de tela inteira de Atendimentos; a lista ainda pode ser
// redimensionada dentro dessa área. Comissões também é uma mesa operacional:
// resumo, pendências e lista usam colunas lado a lado, por isso a tela
// principal aproveita toda a largura disponível. Clientes também é uma mesa
// de dados com muitas colunas; o limite de 1500px só desperdiçava espaço nas
// laterais e forçava a tabela a comprimir informação.
const FULL_WIDTH_ROUTES = ["/pipeline", "/clientes", "/tabelas", "/agenda", "/lista-50", "/whatsapp/central", "/whatsapp/conversas", "/whatsapp/campanhas", "/comissoes", "/comissoes/vendas"];

// Editor de planilha (/planilhas/[id]): igual ao Excel, a grade ocupa a tela
// inteira e rola por dentro — tela fixa (app shell), sem teto de largura e
// com moldura mais justa no topo.
const isSheetEditor = (pathname: string) => /^\/planilhas\/[^/]+$/.test(pathname);

export function AppMain({ children, rhOnly = false }: { children: React.ReactNode; rhOnly?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  // RH: tela fora da lista volta para o Início (vale para endereço digitado e para links internos).
  const blocked = rhOnly && !isRhAllowedPath(pathname);
  useEffect(() => {
    if (blocked) router.replace("/");
  }, [blocked, router]);
  const sheetEditor = isSheetEditor(pathname);
  const isLista50 = pathname === "/lista-50";
  const isAppShell = APP_SHELL_ROUTES.some((route) => pathname === route) || sheetEditor;
  const isFullWidth =
    FULL_WIDTH_ROUTES.some((route) => pathname === route) || pathname.startsWith("/whatsapp/campanhas/") || sheetEditor;
  const hasFlushMobileStickyHeader = pathname.startsWith("/negocios/");

  return (
    <main
      className={`min-h-0 flex-1 overflow-x-hidden ${isLista50 ? "bg-[#0a0a0c]" : ""} ${sheetEditor ? "px-2 pt-2 lg:px-4 lg:pt-3" : "px-4 lg:px-8 lg:pt-8"} ${
        sheetEditor ? "" : hasFlushMobileStickyHeader ? "pt-0" : "pt-4"
      } ${
        isAppShell
          ? // Sem overflow-y-auto NEM scrollbar-gutter aqui — não tem scroll
            // nenhum pra reservar espaço, então reservar só criava uma faixa
            // vazia do lado (ver mesma conversa) sem nunca ter conteúdo pra
            // rolar de verdade.
            //
            // O menu mobile agora participa do fluxo do shell. Este padding
            // é apenas a moldura visual do painel, não uma compensação pela
            // navegação inferior.
            sheetEditor ? "overflow-y-hidden pb-2 lg:pb-3" : "overflow-y-hidden pb-4 lg:pb-6"
          : // scrollbar-gutter reserva o espaço da barra de rolagem o tempo
            // todo — sem isso, trocar o filtro de período no Relatórios (ou
            // qualquer outra navegação que mude a altura do conteúdo) faz a
            // barra aparecer/sumir e o conteúdo inteiro "pular" alguns
            // pixels pro lado.
            //
            // No mobile basta um respiro curto porque a navegação já ocupa
            // espaço real. O desktop mantém a folga maior das páginas longas.
            "overflow-y-auto pb-6 [scrollbar-gutter:stable] lg:pb-24"
      }`}
    >
      <div
        className={`app-page mx-auto w-full ${isAppShell ? "h-full min-h-0" : "min-h-full"} ${
          isFullWidth ? "" : "max-w-[1500px]"
        }`}
      >
        {blocked ? null : children}
      </div>
    </main>
  );
}
