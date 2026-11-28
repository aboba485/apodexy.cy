"use client";

import { useState, type MouseEvent } from "react";
import type { Reading } from "@/lib/api/types";
import { findPickups, isLampOn } from "@/lib/evidence";
import { formatDayTime } from "@/lib/format";

interface Props {
  readings: Reading[];
  /** Repair cutoff, ms UTC. */
  cutoff: number;
  start: number;
  end: number;
  kind: "light" | "bin";
  width?: number;
  height?: number;
}

const GAP_MS = 6 * 3_600_000; // a longer silence between readings counts as "no data"
const GREEN = "#10b981";
const RED = "#ef4444";
const GREY = "#cbd5e1";
const INK = "#0f172a";

interface Segment {
  from: number;
  to: number;
  on: boolean;
  /** Timestamp of the reading that produced this segment. */
  readingTs: number;
}

function lightSegments(readings: Reading[], start: number, end: number): Segment[] {
  const sorted = [...readings].sort((a, b) => a.ts - b.ts);
  const segments: Segment[] = [];
  sorted.forEach((reading, i) => {
    const next = sorted[i + 1];
    const until = next && next.ts - reading.ts <= GAP_MS ? next.ts : reading.ts + GAP_MS / 2;
    const from = Math.max(reading.ts, start);
    const to = Math.min(until, end);
    if (to > from) segments.push({ from, to, on: isLampOn(reading.value), readingTs: reading.ts });
  });
  return segments;
}

/** Join touching segments of the same state so the bar is drawn without seams. */
function mergeSegments(segments: Segment[]): Segment[] {
  const merged: Segment[] = [];
  for (const s of segments) {
    const prev = merged[merged.length - 1];
    if (prev && prev.on === s.on && s.from - prev.to < 1000) prev.to = s.to;
    else merged.push({ ...s });
  }
  return merged;
}

/** Small evidence chart for a table row: what the sensor said before and after the repair cutoff. */
export function MiniTimeline({ readings, cutoff, start, end, kind, width = 160, height = 24 }: Props) {
  const [tip, setTip] = useState<{ x: number; y: number; text: string; cursor: number } | null>(null);
  const span = Math.max(1, end - start);
  const xOf = (ts: number) => ((Math.min(Math.max(ts, start), end) - start) / span) * width;
  const cutoffX = xOf(cutoff);

  const sorted = [...readings].sort((a, b) => a.ts - b.ts);
  const segments = kind === "light" ? lightSegments(sorted, start, end) : [];
  const pickups = kind === "bin" ? findPickups(sorted) : [];
  const yOf = (level: number) => height - 3 - (Math.min(Math.max(level, 0), 100) / 100) * (height - 6);

  function onMove(event: MouseEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(Math.max((event.clientX - box.left) / box.width, 0), 1);
    const ts = start + ratio * span;
    let text: string;
    if (kind === "light") {
      const seg = segments.find((s) => ts >= s.from && ts <= s.to);
      text = seg
        ? `Lamp ${seg.on ? "ON" : "OFF"} · ${formatDayTime(seg.readingTs)}`
        : `No data · ${formatDayTime(ts)}`;
    } else {
      const before = sorted.filter((r) => r.ts <= ts).pop();
      text = before
        ? `Fill level ${Number(before.value)}% · ${formatDayTime(before.ts)}`
        : `No data · ${formatDayTime(ts)}`;
    }
    setTip({ x: event.clientX, y: box.top, text, cursor: ratio * width });
  }

  // End of the work period. Lights: drawn over the bar. Bins: lighter, under the data.
  const markerColor = kind === "light" ? INK : "#94a3b8";
  const marker =
    cutoff >= start && cutoff <= end ? (
      <g>
        <line x1={cutoffX} y1={2} x2={cutoffX} y2={height - 1} stroke={markerColor} strokeWidth={1.5} />
        <path d={`M${cutoffX - 3},0 L${cutoffX + 3},0 L${cutoffX},4 Z`} fill={markerColor} />
      </g>
    ) : null;

  const label =
    kind === "light"
      ? "Lamp state before and after the repair cutoff"
      : "Bin fill level with collections";

  return (
    <span className="relative inline-block align-middle">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={label}
        className="block cursor-crosshair overflow-visible"
        onMouseMove={onMove}
        onMouseLeave={() => setTip(null)}
      >
        {kind === "light" ? (
          <>
            <rect x={0} y={7} width={width} height={10} rx={3} fill="#e2e8f0" />
            {mergeSegments(segments).map((s, i) => (
              <rect
                key={i}
                x={xOf(s.from)}
                y={7}
                width={Math.max(0.5, xOf(s.to) - xOf(s.from))}
                height={10}
                fill={s.on ? GREEN : RED}
              />
            ))}
          </>
        ) : (
          <>
            <line x1={0} y1={height - 3} x2={width} y2={height - 3} stroke="#e2e8f0" strokeWidth={1} />
            {marker}
            {sorted.length > 1 && (
              <polyline
                fill="none"
                stroke="#64748b"
                strokeWidth={1.5}
                strokeLinejoin="round"
                points={sorted.map((r) => `${xOf(r.ts).toFixed(1)},${yOf(Number(r.value)).toFixed(1)}`).join(" ")}
              />
            )}
            {pickups.map((p) => {
              const x = xOf(p.ts);
              const onRight = x < width - 62;
              return (
                <g key={p.ts}>
                  <circle cx={x} cy={yOf(p.after)} r={3} fill={GREEN} stroke="#fff" strokeWidth={1} />
                  <text
                    x={onRight ? x + 6 : x - 6}
                    y={9}
                    textAnchor={onRight ? "start" : "end"}
                    fontSize={9}
                    fontWeight={600}
                    fill="#047857"
                    stroke="#fff"
                    strokeWidth={3}
                    paintOrder="stroke"
                  >
                    {p.before}% → {p.after}%
                  </text>
                </g>
              );
            })}
          </>
        )}

        {kind === "light" && marker}

        {tip && <line x1={tip.cursor} y1={0} x2={tip.cursor} y2={height} stroke={INK} strokeOpacity={0.35} strokeWidth={1} />}
      </svg>
      {tip && (
        <span
          role="tooltip"
          className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-xs font-medium text-white shadow-lg"
          style={{ left: tip.x, top: tip.y - 6 }}
        >
          {tip.text}
        </span>
      )}
    </span>
  );
}

export function TimelineLegend({ kind }: { kind: "light" | "bin" }) {
  if (kind === "bin") {
    return (
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 bg-slate-500" aria-hidden /> Fill level
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden /> Collection
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-3 w-0.5 bg-slate-400" aria-hidden /> End of work period
        </span>
      </p>
    );
  }
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
      <span className="flex items-center gap-1.5">
        <span className="h-2 w-3 rounded-sm" style={{ background: GREEN }} aria-hidden /> Lamp on
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-2 w-3 rounded-sm" style={{ background: RED }} aria-hidden /> Lamp off
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-2 w-3 rounded-sm" style={{ background: GREY }} aria-hidden /> No data
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-3 w-0.5 bg-slate-900" aria-hidden /> Repair deadline
      </span>
    </p>
  );
}
