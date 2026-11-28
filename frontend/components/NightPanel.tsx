"use client";

import { useState, type CSSProperties, type MouseEvent } from "react";
import type { EvidenceKind, InvoiceLine } from "@/lib/api/types";
import { cutoffDate, describeNight, panelNote, rawEvidence, sortLines } from "@/lib/evidence";
import { formatDay, formatDayNumber, formatMonth, startOfDayMs, toYmd } from "@/lib/format";
import { VerdictIcon } from "./badges";
import { Dot } from "./Dots";

interface Tip {
  x: number;
  y: number;
  text: string;
}

function Tooltip({ tip }: { tip: Tip | null }) {
  if (!tip) return null;
  return (
    <span
      role="tooltip"
      className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md bg-paper px-2 py-1 text-xs font-semibold text-ink"
      style={{ left: tip.x, top: tip.y - 8 }}
    >
      {tip.text}
    </span>
  );
}

/** "Nov 2026" or "Oct – Nov 2026" for the dates on the axis. */
function monthSpan(first: string, last: string): string {
  const a = formatMonth(first.slice(0, 7));
  const b = formatMonth(last.slice(0, 7));
  const short = (label: string) => label.replace(/^(\w{3})\w*/, "$1");
  return a === b ? short(a) : `${short(a).split(" ")[0]} – ${short(b)}`;
}

function nextDay(day: string): string {
  return toYmd(startOfDayMs(day) + 36 * 3_600_000);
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
    gridTemplateColumns: `max-content 20px repeat(${dates.length}, minmax(14px, 1fr)) auto`,
    // The whole panel lights up in about 1.6 s: the last column starts at 1.28 s and fades for 0.32 s.
    ["--step" as string]: `${Math.round(1280 / Math.max(1, dates.length - 1))}ms`,
  };

  return (
    <div className={`rounded-xl bg-night px-5 py-4 ${animate ? "light-up" : ""}`}>
      <div className="grid items-center" style={grid} onMouseLeave={() => setTip(null)}>
        <span className="pr-3 text-xs text-paper/60">
          {kind === "light" ? "Night of" : "Day"} · {monthSpan(dates[0], dates[dates.length - 1])}
        </span>
        <span />
        {dates.map((date, i) => (
          <span key={date} className={`flex h-7 items-center justify-center text-xs text-paper/60 ${edge(i)}`}>
            {formatDayNumber(date)}
          </span>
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

      <p className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-paper/75">
        <span className="flex items-center gap-2">
          <Dot state="lit" size={10} /> {kind === "light" ? "Lit at night" : "Online"}
        </span>
        <span className="flex items-center gap-2">
          <Dot state="dark" size={10} /> {kind === "light" ? "Dark at night" : "Offline"}
        </span>
        <span className="flex items-center gap-2">
          <Dot state="no_data" size={10} /> No data
        </span>
      </p>
      <Tooltip tip={tip} />
    </div>
  );
}

/** Bins: the same panel with a fill-level row per bin and collection markers instead of dots. */
function BinPanel({ lines }: { lines: InvoiceLine[] }) {
  const stamps = lines.flatMap((l) => l.evidence.readings.map((r) => r.ts));
  const firstDay = toYmd(Math.min(...stamps));
  const lastDay = toYmd(Math.max(...stamps));
  const days: string[] = [];
  for (let day = firstDay; day <= lastDay; day = nextDay(day)) days.push(day);
  const start = startOfDayMs(firstDay);
  const end = startOfDayMs(nextDay(lastDay));
  const span = Math.max(1, end - start);
  const pct = (ts: number) => ((Math.min(Math.max(ts, start), end) - start) / span) * 100;
  const yOf = (level: number) => 25 - (Math.min(Math.max(level, 0), 100) / 100) * 22;
  const cutoff = lines[0].evidence.cutoff;
  const cutoffPct = pct(cutoff);
  const hasCutoff = cutoff > start && cutoff < end;

  const cutoffLine = hasCutoff ? (
    <span className="absolute inset-y-0 border-l border-paper/60" style={{ left: `${cutoffPct}%` }} aria-hidden />
  ) : null;

  return (
    <div className="rounded-xl bg-night px-5 py-4">
      <div className="grid items-center" style={{ gridTemplateColumns: "max-content 20px minmax(0, 1fr) auto" }}>
        <span className="pr-3 text-xs text-paper/60">Fill level · {monthSpan(firstDay, lastDay)}</span>
        <span />
        <span className="relative flex h-7">
          {days.map((day) => (
            <span key={day} className="flex flex-1 items-center justify-center text-xs text-paper/60">
              {formatDayNumber(day)}
            </span>
          ))}
          {cutoffLine}
        </span>
        <span />

        {lines.map((line) => {
          const readings = [...line.evidence.readings].sort((a, b) => a.ts - b.ts);
          return (
            <div key={line.id} className="contents" role="row">
              <RowLabel line={line} />
              <span className="relative block h-7">
                <svg
                  className="absolute inset-0 h-full w-full text-paper/60"
                  viewBox="0 0 100 28"
                  preserveAspectRatio="none"
                  role="img"
                  aria-label={`Fill level of bin ${line.device_id}`}
                >
                  <polyline
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={1.5}
                    vectorEffect="non-scaling-stroke"
                    points={readings.map((r) => `${pct(r.ts).toFixed(2)},${yOf(r.value).toFixed(1)}`).join(" ")}
                  />
                </svg>
                {cutoffLine}
                {line.evidence.pickups.map((p) => {
                  const x = pct(p.ts);
                  const labelRight = x < 62;
                  return (
                    <span key={p.ts} className="absolute inset-y-0" style={{ left: `${x}%` }}>
                      <span
                        className="absolute h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-paper"
                        style={{ top: yOf(p.level_after) - 5 }}
                        aria-hidden
                      />
                      <span
                        className={`absolute top-0 whitespace-nowrap text-xs font-semibold text-paper ${
                          labelRight ? "left-2.5" : "right-2.5"
                        }`}
                      >
                        {p.level_before}% → {p.level_after}%
                      </span>
                    </span>
                  );
                })}
              </span>
              <RowNote line={line} />
            </div>
          );
        })}

        {hasCutoff && (
          <>
            <span />
            <span />
            <span className="relative block h-7">
              <span
                className="absolute inset-y-0 flex items-end whitespace-nowrap border-l border-paper/60 pl-2 text-xs text-paper/75"
                style={{ left: `${cutoffPct}%` }}
              >
                End of work period
              </span>
            </span>
            <span />
          </>
        )}
      </div>

      <p className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-paper/75">
        <span className="flex items-center gap-2">
          <span className="h-0.5 w-4 bg-paper/60" aria-hidden /> Fill level
        </span>
        <span className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full bg-paper" aria-hidden /> Collection, with the level before and after
        </span>
      </p>
    </div>
  );
}

/**
 * The sensor evidence for a whole invoice on the night colour: one row per line,
 * problem rows first. `animate` lights the dots up left to right once, on mount.
 */
export function NightPanel({ lines, animate = false }: { lines: InvoiceLine[]; animate?: boolean }) {
  const sorted = sortLines(lines);
  if (sorted.length === 0) return null;
  const kind = sorted[0].evidence.kind;
  return kind === "bin" ? <BinPanel lines={sorted} /> : <DotPanel lines={sorted} kind={kind} animate={animate} />;
}
