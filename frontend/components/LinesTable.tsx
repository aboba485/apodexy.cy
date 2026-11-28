import type { CSSProperties } from "react";
import type { InvoiceLine } from "@/lib/api/types";
import { describeEvidence, describeNight, nightAxis, rawEvidence, sortLines, type NightAxis } from "@/lib/evidence";
import { formatDay, formatDayNumber, formatEUR } from "@/lib/format";
import { VerdictBadge } from "./badges";
import { Dot } from "./Dots";

const headClass = "border-b border-ink/10 text-left text-xs text-silent";

/** Plain list of lines without verdicts: used while the decision is still pending. */
export function PlainLinesTable({ lines }: { lines: InvoiceLine[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className={headClass}>
            <th className="py-2.5 pl-5 pr-3 font-semibold">Device</th>
            <th className="px-3 py-2.5 font-semibold">Work</th>
            <th className="py-2.5 pl-3 pr-5 text-right font-semibold">Amount</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-ink/10">
          {lines.map((line) => (
            <tr key={line.id}>
              <td className="py-2.5 pl-5 pr-3 font-semibold text-ink">{line.device_id}</td>
              <td className="px-3 py-2.5 text-ink/70">{line.description}</td>
              <td className="py-2.5 pl-3 pr-5 text-right text-ink">{formatEUR(line.amount)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- compact dot strip

/** Width of one night in the strip and the padding on each side, in px. */
const STRIP_COL = 16;
const STRIP_PAD = 10;

function stripGrid(axis: NightAxis): CSSProperties {
  return { gridTemplateColumns: `repeat(${axis.dates.length}, ${STRIP_COL}px)`, paddingInline: STRIP_PAD };
}

/** The repair deadline: one line at the same place in every row, so it runs through the whole column. */
function DeadlineRule({ axis }: { axis: NightAxis }) {
  if (axis.firstAfter < 0) return null;
  return (
    <span
      className="absolute inset-y-0 border-l border-paper/60"
      style={{ left: STRIP_PAD + axis.firstAfter * STRIP_COL }}
      aria-hidden
    />
  );
}

/** Column header of the strip: the shared date axis, labelled at its start, the deadline and its end. */
function StripHead({ axis }: { axis: NightAxis }) {
  const last = axis.dates.length - 1;
  const labelled = new Set([0, last]);
  if (axis.firstAfter >= 2 && axis.firstAfter <= last - 2) labelled.add(axis.firstAfter);
  return (
    <th
      scope="col"
      className="relative rounded-t-md bg-night p-0 font-normal"
      // A fixed width keeps the table from stretching the strip and leaving a gap after the last night.
      style={{ width: axis.dates.length * STRIP_COL + 2 * STRIP_PAD }}
    >
      <span className="sr-only">{axis.kind === "light" ? "Nights" : "Days"}</span>
      <span className="grid items-center py-2.5 text-paper/75" style={stripGrid(axis)} aria-hidden>
        {axis.dates.map((date, i) => (
          // The deadline day is labelled just right of the deadline line, not across it.
          <span key={date} className={`flex whitespace-nowrap ${i === axis.firstAfter ? "pl-1" : "justify-center"}`}>
            {labelled.has(i) ? formatDayNumber(date) : ""}
          </span>
        ))}
      </span>
      <DeadlineRule axis={axis} />
    </th>
  );
}

/** One line's nights as lamp-light dots, on the axis shared by the whole table. */
function StripCell({ line, axis, last }: { line: InvoiceLine; axis: NightAxis; last: boolean }) {
  const byDate = new Map(line.evidence.nights.map((n) => [n.night, n]));
  const lit = line.evidence.nights.filter((n) => n.state === "lit").length;
  const unit = axis.kind === "light" ? "nights lit" : "days online";
  return (
    <td className={`relative bg-night p-0 ${last ? "rounded-b-md" : ""}`}>
      <span
        className="grid items-center py-2.5"
        style={stripGrid(axis)}
        role="img"
        aria-label={`${lit} of ${axis.dates.length} ${unit}`}
      >
        {axis.dates.map((date) => {
          const night = byDate.get(date) ?? { night: date, state: "no_data" as const };
          return (
            <span key={date} className="flex justify-center" title={describeNight(night, axis.kind)}>
              <Dot state={night.state} size={9} />
            </span>
          );
        })}
      </span>
      <DeadlineRule axis={axis} />
    </td>
  );
}

/** Key for the dot strip. Sits beside the table heading. */
export function StripLegend({ axis }: { axis: NightAxis }) {
  const light = axis.kind === "light";
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md bg-night px-3 py-1.5 text-xs text-paper/80">
      <span className="flex items-center gap-1.5">
        <Dot state="lit" size={9} /> {light ? "Lit at night" : "Online"}
      </span>
      <span className="flex items-center gap-1.5">
        <Dot state="dark" size={9} /> {light ? "Dark at night" : "Offline"}
      </span>
      <span className="flex items-center gap-1.5">
        <Dot state="no_data" size={9} /> No data
      </span>
      {axis.firstAfter >= 0 && (
        <span className="flex items-center gap-1.5">
          <span className="h-3.5 border-l border-paper/60" aria-hidden /> Repair deadline {formatDay(axis.deadline)}
        </span>
      )}
    </p>
  );
}

/**
 * Invoice lines with the verdict and one plain-English sentence of evidence, problem lines first.
 * `strip` adds a compact column of lamp-light dots, one per night, on one axis for all lines.
 */
export function LinesTable({ lines, strip = false }: { lines: InvoiceLine[]; strip?: boolean }) {
  const axis = strip ? nightAxis(lines) : null;
  const sorted = sortLines(lines);
  return (
    <div className={`overflow-x-auto ${axis ? "pb-3" : ""}`}>
      <table className={`w-full text-sm ${axis ? "min-w-[880px]" : "min-w-[640px]"}`}>
        <thead>
          <tr className={headClass}>
            <th className="py-2.5 pl-5 pr-3 font-semibold">Device</th>
            {axis && <StripHead axis={axis} />}
            <th className="px-3 py-2.5 font-semibold">Work</th>
            <th className="px-3 py-2.5 text-right font-semibold">Amount</th>
            <th className="px-3 py-2.5 font-semibold">Sensor check</th>
            <th className="py-2.5 pl-3 pr-5 font-semibold">Evidence</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-ink/10">
          {sorted.map((line, i) => (
            <tr key={line.id}>
              <td className="whitespace-nowrap py-2.5 pl-5 pr-3 font-semibold text-ink">{line.device_id}</td>
              {axis && <StripCell line={line} axis={axis} last={i === sorted.length - 1} />}
              <td className="whitespace-nowrap px-3 py-2.5 text-ink/70">{line.description}</td>
              <td
                className={`px-3 py-2.5 text-right ${
                  line.verdict === "confirmed" ? "text-ink" : "text-withheld line-through"
                }`}
              >
                {formatEUR(line.amount)}
              </td>
              <td className="px-3 py-2.5">
                <VerdictBadge verdict={line.verdict} />
              </td>
              <td className="py-2.5 pl-3 pr-5 text-ink" title={rawEvidence(line)}>
                {describeEvidence(line)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
