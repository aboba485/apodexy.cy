"use client";

import { useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import type { EvidenceKind, InvoiceLine } from "@/lib/api/types";
import { cutoffDate, describeNight, panelNote, rawEvidence, sortLines } from "@/lib/evidence";
import { dayAndMonth, formatDay, formatPeriod } from "@/lib/format";
import { VerdictIcon } from "./badges";
import { Dot } from "./Dots";
import { Tooltip, type Tip } from "./evidence/Tooltip";

/** One date on the axis: the day over its month, so every column carries both ("30" / "Nov", "1" / "Dec"). */
function AxisDate({ date, className = "" }: { date: string; className?: string }) {
  const { day, month } = dayAndMonth(date);
  return (
    <span className={`flex h-9 flex-col items-center justify-center text-xs leading-4 text-paper/60 ${className}`}>
      <span>{day}</span>
      <span>{month}</span>
    </span>
  );
}

/** Title of a panel with its key on the same line. */
function PanelHead({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
      <h2 className="text-sm font-semibold text-paper">{title}</h2>
      <p className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-paper/75">{children}</p>
    </div>
  );
}

function RowLabel({ line }: { line: InvoiceLine }) {
  return (
    <>
      <span className="flex h-7 items-center whitespace-nowrap pr-3 text-sm font-semibold text-paper" title={rawEvidence(line)}>
        {line.device_id}
      </span>
      <span className="flex h-7 items-center">
        <VerdictIcon verdict={line.verdict} />
      </span>
    </>
  );
}

function RowNote({ line }: { line: InvoiceLine }) {
  return <span className="flex h-7 items-center whitespace-nowrap pl-3 text-xs text-paper/75">{panelNote(line)}</span>;
}

/**
 * Lights (one dot per night) and info screens (one dot per day): every line on one
 * shared date axis, with the repair deadline as a single line through all rows.
 */
function DotPanel({ lines, kind, animate }: { lines: InvoiceLine[]; kind: EvidenceKind; animate: boolean }) {
  const [tip, setTip] = useState<Tip | null>(null);
  const longest = lines.reduce((a, b) => (b.evidence.nights.length > a.evidence.nights.length ? b : a));
  const dates = longest.evidence.nights.map((n) => n.night);
  const deadline = cutoffDate(longest.evidence.cutoff);
  const firstAfter = kind === "light" ? dates.findIndex((d) => d > deadline) : -1;
  const hasDeadline = firstAfter > 0;
  const edge = (i: number) => (hasDeadline && i === firstAfter ? "border-l border-paper/60" : "");

  function show(event: MouseEvent<HTMLSpanElement>, text: string) {
    const box = event.currentTarget.getBoundingClientRect();
    setTip({ x: box.left + box.width / 2, y: box.top, text });
  }

  const grid: CSSProperties = {
    gridTemplateColumns: `max-content 20px repeat(${dates.length}, minmax(30px, 1fr)) auto`,
    // The whole panel lights up in about 1.6 s: the last column starts at 1.28 s and fades for 0.32 s.
    ["--step" as string]: `${Math.round(1280 / Math.max(1, dates.length - 1))}ms`,
  };

  return (
    <div className={`rounded-xl bg-night px-5 py-4 ${animate ? "light-up" : ""}`}>
      <PanelHead title={`${kind === "light" ? "Nights" : "Days"} ${formatPeriod(dates[0], dates[dates.length - 1])}`}>
        <span className="flex items-center gap-2">
          <Dot state="lit" size={10} /> {kind === "light" ? "Lit at night" : "Online"}
        </span>
        <span className="flex items-center gap-2">
          <Dot state="dark" size={10} /> {kind === "light" ? "Dark at night" : "Offline"}
        </span>
        <span className="flex items-center gap-2">
          <Dot state="no_data" size={10} /> No data
        </span>
      </PanelHead>
      <div className="mt-1 grid items-center overflow-x-auto" style={grid} onMouseLeave={() => setTip(null)}>
        <span />
        <span />
        {dates.map((date, i) => (
          <AxisDate key={date} date={date} className={edge(i)} />
        ))}
        <span />

        {lines.map((line) => (
          <div key={line.id} className="contents" role="row">
            <RowLabel line={line} />
            {dates.map((date, i) => {
              const night = line.evidence.nights.find((n) => n.night === date) ?? { night: date, state: "no_data" as const };
              return (
                <span
                  key={date}
                  className={`flex h-7 items-center justify-center ${edge(i)}`}
                  style={{ ["--col" as string]: i }}
                  onMouseEnter={(e) => show(e, describeNight(night, kind))}
                >
                  <Dot state={night.state} />
                </span>
              );
            })}
            <RowNote line={line} />
          </div>
        ))}

        {hasDeadline && (
          <>
            <span />
            <span />
            <span
              className="flex h-7 items-end whitespace-nowrap border-l border-paper/60 pl-2 text-xs text-paper/75"
              style={{ gridColumn: `${firstAfter + 3} / -1` }}
            >
              Repair deadline {formatDay(deadline)}
            </span>
          </>
        )}
      </div>
      <Tooltip tip={tip} on="night" />
    </div>
  );
}

/**
 * The sensor evidence for a whole invoice on the night colour: one row per line,
 * problem rows first. `animate` lights the dots up left to right once, on mount.
 * Bins have no panel: their evidence is the fill-level chart in the lines table.
 */
export function NightPanel({ lines, animate = false }: { lines: InvoiceLine[]; animate?: boolean }) {
  const sorted = sortLines(lines);
  const kind = sorted[0]?.evidence.kind;
  if (!kind || kind === "bin") return null;
  return <DotPanel lines={sorted} kind={kind} animate={animate} />;
}
