/**
 * Memória de "onde eu estava" nos Relatórios: a URL (aba e filtros), a rolagem
 * e o consultor aberto. Gravada ao sair pelo "Ver negócios" e usada ao voltar,
 * tanto pelo botão da tela quanto pelo voltar do navegador. Só nesta aba do
 * navegador (sessionStorage).
 */
const KEY = "crm:relatorios:return";

type ReportReturn = { url: string; top: number; ownerId: string; used: boolean };

function read(): ReportReturn | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as ReportReturn | null;
    return saved && typeof saved.url === "string" && saved.url.startsWith("/relatorios") ? saved : null;
  } catch {
    return null;
  }
}

function write(value: ReportReturn) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(value));
  } catch {
    // Sem sessionStorage a volta cai no relatório padrão.
  }
}

export function scrollContainer(): HTMLElement | null {
  return document.querySelector("main");
}

export function currentUrl(): string {
  return window.location.pathname + window.location.search;
}

export function saveReportReturn(ownerId: string) {
  write({ url: currentUrl(), top: scrollContainer()?.scrollTop ?? 0, ownerId, used: false });
}

/** Endereço pra voltar; também rearma a restauração. */
export function takeReportReturnUrl(): string {
  const saved = read();
  if (!saved) return "/relatorios";
  write({ ...saved, used: false });
  return saved.url;
}

/** O que restaurar nesta tela, ou null quando a pessoa chegou por outro caminho. */
export function pendingReportReturn(): ReportReturn | null {
  const saved = read();
  return saved && !saved.used && saved.url === currentUrl() ? saved : null;
}

export function finishReportReturn() {
  const saved = read();
  if (saved) write({ ...saved, used: true });
}

/** Rola até `top`, esperando o conteúdo crescer; para se a pessoa rolar antes. */
export function restoreScroll(top: number): () => void {
  const el = scrollContainer();
  const deadline = Date.now() + 1200;
  let frame = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    el?.removeEventListener("wheel", stop);
    el?.removeEventListener("touchstart", stop);
  };
  const step = () => {
    if (!el) return;
    el.scrollTop = top;
    if (Date.now() < deadline) frame = requestAnimationFrame(step);
    else stop();
  };
  el?.addEventListener("wheel", stop, { passive: true });
  el?.addEventListener("touchstart", stop, { passive: true });
  frame = requestAnimationFrame(step);
  return stop;
}
