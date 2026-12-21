import { formatCurrency } from "@/lib/format";
import type { WonDealSplit } from "@/lib/reports/won-deals";

/** Com quem a venda foi dividida e quanto ela vale inteira (líquido e bruto). */
export function WonDealSplitNote({ split }: { split: WonDealSplit }) {
  return (
    <span className="mt-0.5 block text-sm leading-snug text-neutral-500 tabular-nums dark:text-neutral-400">
      <span className="font-medium text-neutral-800 dark:text-neutral-200">
        Dividido com {split.others.map((o) => `${o.name} (${o.percent}%)`).join(", ")}
      </span>
      {" · "}Venda inteira {formatCurrency(split.totalValue)}
      {split.totalGrossValue !== null && <>, bruto {formatCurrency(split.totalGrossValue)}</>}
    </span>
  );
}
