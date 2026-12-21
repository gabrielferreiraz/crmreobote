"use client";

import { useEffect } from "react";
import { finishReportReturn, pendingReportReturn, restoreScroll } from "./report-return";

/** Invisível: ao voltar de "Negócios ganhos", devolve a rolagem de antes (ver report-return.ts). */
export function ReportReturnRestore() {
  useEffect(() => {
    const saved = pendingReportReturn();
    if (!saved) return;
    const stop = restoreScroll(saved.top);
    // Depois dos cards do ranking lerem a mesma memória ao montar.
    const timer = setTimeout(finishReportReturn, 1500);
    return () => {
      stop();
      clearTimeout(timer);
    };
  }, []);

  return null;
}
