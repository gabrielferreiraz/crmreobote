import ExcelJS from "exceljs";
import { NextResponse } from "next/server";
import { sanitizeCell } from "@/lib/csv-sanitize";
import { brazilDateKey } from "@/lib/timezone";

/**
 * Planilha dos relatórios: a 1ª aba diz o que foi filtrado, as demais são
 * tabelas simples (cabeçalho fixo, com filtro) prontas pra somar no Excel.
 */
export type CellKind = "money" | "int" | "percent" | "date";
export type Cell = string | number | null | { v: number | Date; kind: CellKind };
export type ReportSheet = { name: string; headers: string[]; rows: Cell[][] };

const FORMATS: Record<CellKind, string> = {
  money: '[$R$-pt-BR] #,##0.00;-[$R$-pt-BR] #,##0.00',
  int: "#,##0",
  percent: "0%",
  date: "dd/mm/yyyy",
};

export const money = (v: number | null | undefined): Cell => (v == null ? null : { v, kind: "money" });
export const int = (v: number | null | undefined): Cell => (v == null ? null : { v, kind: "int" });
/** Recebe de 0 a 100. */
export const percent = (v: number | null | undefined): Cell => (v == null ? null : { v: v / 100, kind: "percent" });
/** Só o dia, no calendário de Campo Grande (o Excel não conhece fuso). */
export const day = (v: Date | string | null | undefined): Cell =>
  v ? { v: new Date(`${brazilDateKey(new Date(v))}T00:00:00Z`), kind: "date" } : null;

/** "2026-11-30" → "30/11/2026". */
export const dayKeyLabel = (key: string) => key.split("-").reverse().join("/");

/** Texto que a tela mostra ("R$ 1.000,00", "40%", "3 encontros") de volta a número, pra somar no Excel. */
export function fromDisplay(value: string | number | null | undefined): Cell {
  if (value == null) return null;
  if (typeof value === "number") return int(value);
  const text = value.replace(/\s+/g, " ").trim();
  const number = (raw: string) => Number(raw.replace(/\./g, "").replace(",", "."));
  const currency = /^(-?)R\$ ?([\d.]+,\d{2})$/.exec(text);
  if (currency) return money((currency[1] ? -1 : 1) * number(currency[2]));
  const pct = /^(\d+)%$/.exec(text);
  if (pct) return percent(Number(pct[1]));
  const counted = /^([\d.]+) (encontros?|ação|ações|tarefas?|enviadas?|negócios?|alteração|alterações)$/.exec(text);
  if (counted) return int(number(counted[1]));
  return text;
}

function sheetName(name: string): string {
  return name.replace(/[*?:\\/[\]]/g, " ").slice(0, 31);
}

export async function xlsxResponse({
  filename,
  title,
  filters,
  sheets,
}: {
  /** Sem extensão; a data de hoje é acrescentada. */
  filename: string;
  title: string;
  filters: [label: string, value: string][];
  sheets: ReportSheet[];
}) {
  const workbook = new ExcelJS.Workbook();
  workbook.created = new Date();

  const about = workbook.addWorksheet("Filtros");
  about.columns = [{ width: 24 }, { width: 80 }];
  about.addRow([title]).font = { size: 14, bold: true };
  about.addRow([]);
  const generatedAt = new Date().toLocaleString("pt-BR", { timeZone: "America/Campo_Grande", dateStyle: "short", timeStyle: "short" });
  for (const [label, value] of [...filters, ["Gerado em", generatedAt] as [string, string]]) {
    const row = about.addRow([label, sanitizeCell(value)]);
    row.getCell(1).font = { bold: true };
    row.getCell(2).alignment = { wrapText: true, vertical: "top" };
  }

  for (const sheet of sheets) {
    const ws = workbook.addWorksheet(sheetName(sheet.name), { views: [{ state: "frozen", ySplit: 1 }] });
    ws.addRow(sheet.headers);
    const header = ws.getRow(1);
    header.font = { bold: true };
    header.eachCell((cell) => {
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDE9FE" } };
    });
    const widths = sheet.headers.map((h) => h.length);
    for (const cells of sheet.rows) {
      const row = ws.addRow(
        cells.map((c) => (c === null ? null : typeof c === "object" ? c.v : sanitizeCell(c))),
      );
      cells.forEach((c, i) => {
        if (c !== null && typeof c === "object") row.getCell(i + 1).numFmt = FORMATS[c.kind];
        const length = c === null ? 0 : typeof c === "object" ? (c.kind === "money" ? 18 : 10) : String(c).length;
        widths[i] = Math.max(widths[i] ?? 0, length);
      });
    }
    widths.forEach((w, i) => (ws.getColumn(i + 1).width = Math.min(Math.max(w + 2, 10), 48)));
    if (sheet.rows.length > 0) {
      ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: sheet.rows.length + 1, column: sheet.headers.length } };
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return new NextResponse(buffer as ArrayBuffer, {
    headers: {
      "Cache-Control": "private, no-store",
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}-${brazilDateKey()}.xlsx"`,
    },
  });
}
