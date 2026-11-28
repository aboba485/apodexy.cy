"use client";

import { useState, type MouseEvent } from "react";
import type { NightReading, NightState, Pickup, Reading } from "@/lib/api/types";
import { cutoffDate, describeNight } from "@/lib/evidence";
import { formatDayTime } from "@/lib/format";

interface Common {
  /** Repair cutoff (end of the work period), ms UTC. */
  cutoff: number;
  width?: number;
  height?: number;
}

type Props =
  | (Common & { kind: "light"; nights: NightReading[] })
  | (Common & { kind: "bin"; readings: Reading[]; pickups: Pickup[] });

const GREEN = "#10b981";
const RED = "#ef4444";
const GREY = "#cbd5e1";
const INK = "#0f172a";

const NIGHT_COLOR: Record<NightState, string> = { lit: GREEN, dark: RED, no_data: GREY };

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
      className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-xs font-medium text-white shadow-lg"
      style={{ left: tip.x, top: tip.y - 6 }}
    >
      {tip.text}
    </span>
  );
}

function CutoffMarker({ x, height, color = INK }: { x: number; height: number; color?: string }) {
  return (
    <g>
      <line x1={x} y1={2} x2={x} y2={height - 1} stroke={color} strokeWidth={1.5} />
      <path d={`M${x - 3},0 L${x + 3},0 L${x},4 Z`} fill={color} />
    </g>
  );
}

/**
 * Street light: one cell per night. Daytime is not shown at all, because lamps
 * are off by day by design; only the night tells whether the repair worked.
 */
function LightTimeline({ nights, cutoff, width, height }: { nights: NightReading[]; cutoff: number; width: number; height: number }) {
  const [tip, setTip] = useState<(Tip & { index: number }) | null>(null);
  const deadline = cutoffDate(cutoff);
  // The marker sits between the last night before the deadline and the first one after it.
  const firstAfter = nights.findIndex((n) => n.night > deadline);
  const hasMarker = firstAfter > 0;

  const gap = 2;
  const markerGap = 7;
  const count = Math.max(nights.length, 1);
  const cellWidth = (width - gap * (count - 1) - (hasMarker ? markerGap - gap : 0)) / count;
  const xOf = (i: number) => i * (cellWidth + gap) + (hasMarker && i >= firstAfter ? markerGap - gap : 0);
  const cellTop = 5;
  const cellHeight = height - 9;

  function show(event: MouseEvent<SVGRectElement>, index: number) {
    const box = event.currentTarget.getBoundingClientRect();
    setTip({ index, x: box.left + box.width / 2, y: box.top, text: describeNight(nights[index]) });
  }

  return (
    <span className="relative inline-block align-middle">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Lamp state each night, before and after the repair deadline"
        className="block overflow-visible"
        onMouseLeave={() => setTip(null)}
      >
        {nights.map((night, i) => (
          <rect
            key={night.night}
            x={xOf(i)}
            y={cellTop}
            width={Math.max(1, cellWidth)}
            height={cellHeight}
            rx={2}
            fill={NIGHT_COLOR[night.state]}
            stroke={tip?.index === i ? INK : "none"}
            strokeWidth={1.5}
            onMouseEnter={(e) => show(e, i)}
            onMouseMove={(e) => show(e, i)}
          />
        ))}
        {hasMarker && <CutoffMarker x={xOf(firstAfter) - markerGap / 2} height={height} />}
      </svg>
      <Tooltip tip={tip} />
    </span>
  );
}

/** Bin: fill-level line with the collections the sensor recorded. */
function BinTimeline({ readings, pickups, cutoff, width, height }: { readings: Reading[]; pickups: Pickup[]; cutoff: number; width: number; height: number }) {
  const [tip, setTip] = useState<(Tip & { cursor: number }) | null>(null);
  const sorted = [...readings].sort((a, b) => a.ts - b.ts);
  const start = sorted.length ? sorted[0].ts : cutoff - 1;
  const end = sorted.length ? sorted[sorted.length - 1].ts : cutoff;
  const span = Math.max(1, end - start);
  const xOf = (ts: number) => ((Math.min(Math.max(ts, start), end) - start) / span) * width;
  const yOf = (level: number) => height - 3 - (Math.min(Math.max(level, 0), 100) / 100) * (height - 6);

  function onMove(event: MouseEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(Math.max((event.clientX - box.left) / box.width, 0), 1);
    const ts = start + ratio * span;
    const before = sorted.filter((r) => r.ts <= ts).pop();
    const text = before
      ? `Fill level ${before.value}% · ${formatDayTime(before.ts)}`
      : `No data · ${formatDayTime(ts)}`;
    setTip({ x: event.clientX, y: box.top, text, cursor: ratio * width });
  }

  return (
    <span className="relative inline-block align-middle">
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label="Bin fill level with collections"
        className="block cursor-crosshair overflow-visible"
        onMouseMove={onMove}
        onMouseLeave={() => setTip(null)}
      >
        <line x1={0} y1={height - 3} x2={width} y2={height - 3} stroke="#e2e8f0" strokeWidth={1} />
        {cutoff >= start && cutoff <= end && <CutoffMarker x={xOf(cutoff)} height={height} color="#94a3b8" />}
        {sorted.length > 1 && (
          <polyline
            fill="none"
            stroke="#64748b"
            strokeWidth={1.5}
            strokeLinejoin="round"
            points={sorted.map((r) => `${xOf(r.ts).toFixed(1)},${yOf(r.value).toFixed(1)}`).join(" ")}
          />
        )}
        {pickups.map((p) => {
          const x = xOf(p.ts);
          const onRight = x < width - 62;
          return (
            <g key={p.ts}>
              <circle cx={x} cy={yOf(p.level_after)} r={3} fill={GREEN} stroke="#fff" strokeWidth={1} />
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
                {p.level_before}% → {p.level_after}%
              </text>
            </g>
          );
        })}
        {tip && <line x1={tip.cursor} y1={0} x2={tip.cursor} y2={height} stroke={INK} strokeOpacity={0.35} strokeWidth={1} />}
      </svg>
      <Tooltip tip={tip} />
    </span>
  );
}

/** Small evidence chart for a table row. */
export function MiniTimeline(props: Props) {
  const width = props.width ?? 160;
  const height = props.height ?? 24;
  return props.kind === "light" ? (
    <LightTimeline nights={props.nights} cutoff={props.cutoff} width={width} height={height} />
  ) : (
    <BinTimeline readings={props.readings} pickups={props.pickups} cutoff={props.cutoff} width={width} height={height} />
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
      <span className="font-medium text-slate-600">One cell per night:</span>
      <span className="flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 rounded-sm" style={{ background: GREEN }} aria-hidden /> Lit
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 rounded-sm" style={{ background: RED }} aria-hidden /> Dark
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-2.5 w-2.5 rounded-sm" style={{ background: GREY }} aria-hidden /> No data
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-3 w-0.5 bg-slate-900" aria-hidden /> Repair deadline
      </span>
    </p>
  );
}
