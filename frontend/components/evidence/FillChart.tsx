"use client";

import { useTranslations } from "next-intl";
import { useState, type MouseEvent } from "react";
import type { InvoiceLine } from "@/lib/api/types";
import { useFormat } from "@/lib/useFormat";
import { Tooltip, type Tip } from "./Tooltip";

/** Size of the plot in px. The label of a late pickup may run into the gutter on the right. */
const WIDTH = 180;
const HEIGHT = 36;
const LABEL_GUTTER = 80;
const LABEL_WIDTH = 72;
const PLOT_TOP = 5;
const PLOT_BOTTOM = HEIGHT - 5;
/** How close the pointer must be to a pickup, in px, to show the pickup instead of the level. */
const PICKUP_REACH = 8;

/**
 * Bin evidence for one invoice line: the fill level over the work period, with each
 * collection the sensor recorded and the level before and after it.
 */
export function FillChart({ line }: { line: InvoiceLine }) {
  const t = useTranslations("evidence.fill");
  const f = useFormat();
  const [tip, setTip] = useState<(Tip & { cursor: number }) | null>(null);
  const { cutoff, pickups } = line.evidence;
  const readings = [...line.evidence.readings].sort((a, b) => a.ts - b.ts);
  if (readings.length < 2) return null;

  const start = readings[0].ts;
  const end = readings[readings.length - 1].ts;
  const span = Math.max(1, end - start);
  const xOf = (ts: number) => ((Math.min(Math.max(ts, start), end) - start) / span) * WIDTH;
  const yOf = (level: number) => PLOT_BOTTOM - (Math.min(Math.max(level, 0), 100) / 100) * (PLOT_BOTTOM - PLOT_TOP);

  // A pickup is labelled when its label does not run into the next pickup; the last one always is.
  const labelled = pickups.filter((p, i) => {
    const next = pickups[i + 1];
    return !next || xOf(next.ts) - xOf(p.ts) >= LABEL_WIDTH + 8;
  });

  function onMove(event: MouseEvent<SVGSVGElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const cursor = Math.min(Math.max(event.clientX - box.left, 0), WIDTH);
    const near = pickups.find((p) => Math.abs(xOf(p.ts) - cursor) <= PICKUP_REACH);
    const ts = start + (cursor / WIDTH) * span;
    const reading = readings.filter((r) => r.ts <= ts).pop() ?? readings[0];
    const text = near
      ? t("emptiedTip", { date: f.dayTime(near.ts), before: near.level_before, after: near.level_after })
      : t("levelTip", { value: reading.value, date: f.dayTime(ts) });
    setTip({ x: box.left + (near ? xOf(near.ts) : cursor), y: box.top, text, cursor: near ? xOf(near.ts) : cursor });
  }

  const summary =
    pickups.length > 0
      ? pickups
          .map((p) => t("emptiedSummary", { date: f.dayTime(p.ts), before: p.level_before, after: p.level_after }))
          .join("; ")
      : t("noCollectionSummary", { first: readings[0].value, last: readings[readings.length - 1].value });

  return (
    <span className="relative inline-block align-middle" style={{ width: WIDTH + LABEL_GUTTER }}>
      <svg
        width={WIDTH}
        height={HEIGHT}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={t("label", { device: line.device_id, summary })}
        className="block cursor-crosshair overflow-visible"
        onMouseMove={onMove}
        onMouseLeave={() => setTip(null)}
      >
        <line x1={0} y1={PLOT_BOTTOM} x2={WIDTH} y2={PLOT_BOTTOM} className="stroke-ink/10" strokeWidth={1} />
        {cutoff >= start && cutoff <= end && (
          <line x1={xOf(cutoff)} y1={0} x2={xOf(cutoff)} y2={HEIGHT} className="stroke-ink/30" strokeWidth={1} />
        )}
        <polyline
          fill="none"
          className="stroke-silent"
          strokeWidth={1.5}
          strokeLinejoin="round"
          points={readings.map((r) => `${xOf(r.ts).toFixed(1)},${yOf(r.value).toFixed(1)}`).join(" ")}
        />
        {pickups.map((p) => (
          <circle
            key={p.ts}
            cx={xOf(p.ts)}
            cy={yOf(p.level_after)}
            r={3.5}
            className="fill-confirmed stroke-paper"
            strokeWidth={1.5}
          />
        ))}
        {/*
          The level is low right after a pickup, so the space to its upper right is free of the
          fill line; the paper outline keeps the end-of-period line from running through the text.
        */}
        {labelled.map((p) => (
          <text
            key={p.ts}
            x={xOf(p.ts) + 7}
            y={PLOT_TOP + 9}
            className="fill-confirmed stroke-paper text-xs font-semibold"
            strokeWidth={4}
            paintOrder="stroke"
          >
            {t("pickup", { before: p.level_before, after: p.level_after })}
          </text>
        ))}
        {tip && <line x1={tip.cursor} y1={0} x2={tip.cursor} y2={HEIGHT} className="stroke-ink/40" strokeWidth={1} />}
      </svg>
      <Tooltip tip={tip} on="paper" />
    </span>
  );
}

/** Key for the fill-level charts of a table. */
export function FillChartLegend() {
  const t = useTranslations("evidence.fill");
  return (
    <p className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-ink/70">
      <span className="flex items-center gap-2">
        <span className="h-0.5 w-4 bg-silent" aria-hidden /> {t("legendLevel")}
      </span>
      <span className="flex items-center gap-2">
        <span className="h-2 w-2 rounded-full bg-confirmed" aria-hidden /> {t("legendCollection")}
      </span>
      <span className="flex items-center gap-2">
        <span className="h-3 border-l border-ink/30" aria-hidden /> {t("legendPeriodEnd")}
      </span>
    </p>
  );
}
