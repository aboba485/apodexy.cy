import type { ReactNode } from "react";
import type { InvoiceLine } from "@/lib/api/types";
import { rawEvidence } from "@/lib/evidence";
import { VerdictIcon } from "../badges";

/** Height of one device row in an evidence panel. */
export const ROW = "flex h-7 items-center";

/**
 * The dark evidence panel: a title with its key on the same line, then one row per
 * invoice line. Each service fills it with its own rows (night dots, uptime strips).
 */
export function EvidencePanel({
  title,
  legend,
  className = "",
  children,
}: {
  title: string;
  legend: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`rounded-xl bg-night px-5 py-4 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <h2 className="text-sm font-semibold text-paper">{title}</h2>
        <p className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-paper/75">{legend}</p>
      </div>
      {children}
    </section>
  );
}

/** One entry of a panel key: a swatch and what it means. */
export function LegendItem({ swatch, children }: { swatch: ReactNode; children: ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      {swatch} {children}
    </span>
  );
}

/** First two cells of a row: the device and its verdict. Raw sensor values sit in the tooltip. */
export function RowLabel({ line }: { line: InvoiceLine }) {
  return (
    <>
      <span className={`${ROW} whitespace-nowrap pr-3 text-sm font-semibold text-paper`} title={rawEvidence(line)}>
        {line.device_id}
      </span>
      <span className={ROW}>
        <VerdictIcon verdict={line.verdict} />
      </span>
    </>
  );
}

/** Last cell of a row: a short note in plain words. */
export function RowNote({ children }: { children: ReactNode }) {
  return <span className={`${ROW} whitespace-nowrap pl-3 text-xs text-paper/75`}>{children}</span>;
}
