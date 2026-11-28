"use client";

import { useState, type MouseEvent } from "react";
import type { InvoiceLine, UptimeState } from "@/lib/api/types";
import type { UptimeKind } from "@/lib/evidence";
import { useEvidenceText } from "@/lib/useEvidenceText";
import { useFormat } from "@/lib/useFormat";
import { EvidencePanel, LegendItem, ROW, RowLabel, RowNote } from "./panel";
import { Tooltip, type Tip } from "./Tooltip";

/** One day of the strip. Offline is quiet grey, not an alarm colour: the verdict icon carries the judgement. */
const SEGMENT: Record<UptimeState, string> = {
  online: "bg-confirmed",
  offline: "bg-silent",
  no_data: "border border-dashed border-silent",
};

function Swatch({ state }: { state: UptimeState }) {
  return <span className={`h-2.5 w-4 ${SEGMENT[state]}`} aria-hidden />;
}

/**
 * Cameras and info screens: one strip per device with one segment per day of the
 * period, every device on the same dates.
 */
export function UptimePanel({ lines, kind }: { lines: InvoiceLine[]; kind: UptimeKind }) {
  const text = useEvidenceText();
  const f = useFormat();
  const [tip, setTip] = useState<Tip | null>(null);
  if (lines.length === 0) return null;

  const longest = lines.reduce((a, b) => (b.evidence.days.length > a.evidence.days.length ? b : a));
  const dates = longest.evidence.days.map((d) => d.day);
  if (dates.length === 0) return null;
  const first = dates[0];
  const last = dates[dates.length - 1];
  const hasGaps = lines.some((line) => line.evidence.days.some((d) => d.state === "no_data"));

  function show(event: MouseEvent<HTMLSpanElement>, label: string) {
    const box = event.currentTarget.getBoundingClientRect();
    setTip({ x: box.left + box.width / 2, y: box.top, text: label });
  }

  return (
    <EvidencePanel
      title={text.uptimeTitle(kind, first, last)}
      legend={
        <>
          <LegendItem swatch={<Swatch state="online" />}>{text.uptimeLabel("online", kind)}</LegendItem>
          <LegendItem swatch={<Swatch state="offline" />}>{text.uptimeLabel("offline", kind)}</LegendItem>
          {hasGaps && <LegendItem swatch={<Swatch state="no_data" />}>{text.uptimeLabel("no_data", kind)}</LegendItem>}
        </>
      }
    >
      <div
        className="mt-1 grid items-center overflow-x-auto"
        style={{ gridTemplateColumns: "max-content 20px minmax(240px, 1fr) auto" }}
        onMouseLeave={() => setTip(null)}
      >
        <span />
        <span />
        <span className={`${ROW} justify-between text-xs text-paper/60`}>
          <span>{f.day(first)}</span>
          <span>{f.day(last)}</span>
        </span>
        <span />

        {lines.map((line) => {
          const byDay = new Map(line.evidence.days.map((d) => [d.day, d]));
          return (
            <div key={line.id} className="contents" role="row">
              <RowLabel line={line} />
              <span className={ROW}>
                <span className="flex h-3.5 w-full gap-0.5 overflow-hidden rounded-md">
                  {dates.map((date) => {
                    const day = byDay.get(date) ?? { day: date, state: "no_data" as const };
                    return (
                      <span
                        key={date}
                        className={`flex-1 ${SEGMENT[day.state]}`}
                        onMouseEnter={(e) => show(e, text.day(day, kind))}
                      />
                    );
                  })}
                </span>
              </span>
              <RowNote>{text.uptimeNote(line, kind)}</RowNote>
            </div>
          );
        })}
      </div>
      <Tooltip tip={tip} on="night" />
    </EvidencePanel>
  );
}
