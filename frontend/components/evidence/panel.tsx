import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { InvoiceLine } from "@/lib/api/types";
import { rawEvidence } from "@/lib/evidence";
import { useFormat } from "@/lib/useFormat";
import { VerdictIcon } from "../badges";

/** Height of one device row in an evidence panel. */
export const ROW = "flex h-7 items-center";

/**
 * The dark evidence panel: a title with its key on the same line, then one row per
 * invoice line. Each service fills it with its own rows (night dots, uptime strips).
 * The rows are a drawing, so they are hidden from screen readers; `table` carries the
 * same evidence as a real table for them.
 */
export function EvidencePanel({
  title,
  legend,
  table,
  className = "",
  children,
}: {
  title: string;
  legend: ReactNode;
  table: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`rounded-xl bg-night px-5 py-4 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <h2 className="text-sm font-semibold text-paper">{title}</h2>
        <p className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-paper/75" aria-hidden>
          {legend}
        </p>
      </div>
      <div aria-hidden>{children}</div>
      {table}
    </section>
  );
}

/** One device of a panel, as words: one cell per date of the axis, and the row note. */
export interface EvidenceRow {
  line: InvoiceLine;
  cells: string[];
  note: string | null;
}

/** The evidence of a panel as a real table. Not drawn: it is what a screen reader reads instead of the dots. */
export function EvidenceTable({ caption, dates, rows }: { caption: string; dates: string[]; rows: EvidenceRow[] }) {
  const t = useTranslations("lines");
  const tv = useTranslations("verdict");
  const f = useFormat();
  return (
    <div className="sr-only">
      <table>
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">{t("device")}</th>
            <th scope="col">{t("check")}</th>
            {dates.map((date) => (
              <th key={date} scope="col">
                {f.day(date)}
              </th>
            ))}
            <th scope="col">{t("evidence")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ line, cells, note }) => (
            <tr key={line.id}>
              <th scope="row">{line.device_id}</th>
              <td>{tv(line.verdict)}</td>
              {cells.map((cell, i) => (
                <td key={dates[i]}>{cell}</td>
              ))}
              <td>{note}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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

/**
 * First two cells of a row: the device and its verdict. Raw sensor values sit in the tooltip.
 * `nameClassName` lets a panel place the name differently on a narrow screen.
 */
export function RowLabel({ line, nameClassName = "" }: { line: InvoiceLine; nameClassName?: string }) {
  return (
    <>
      <span
        className={`${ROW} whitespace-nowrap pr-3 text-sm font-semibold text-paper ${nameClassName}`}
        title={rawEvidence(line)}
      >
        {line.device_id}
      </span>
      <span className={ROW}>
        <VerdictIcon verdict={line.verdict} />
      </span>
    </>
  );
}

/** Last cell of a row: a short note in plain words. */
export function RowNote({ className = `${ROW} whitespace-nowrap pl-3`, children }: { className?: string; children: ReactNode }) {
  return <span className={`text-xs text-paper/75 ${className}`}>{children}</span>;
}
