"use client";

import { useState, type MouseEvent } from "react";
import type { InvoiceLine, UptimeDay, UptimeState } from "@/lib/api/types";
import type { UptimeKind } from "@/lib/evidence";
import { useEvidenceText } from "@/lib/useEvidenceText";
import { useFormat } from "@/lib/useFormat";
import { EvidencePanel, EvidenceTable, LegendItem, ROW, RowLabel, RowNote } from "./panel";
import { Tooltip, type Tip } from "./Tooltip";

/**
 * One day of the strip. Offline is quiet grey, not an alarm colour: the verdict icon
 * carries the judgement. It is hatched, so it differs from online by pattern as well
 * as by colour.
 */
const SEGMENT: Record<UptimeState, string> = {
  online: "bg-confirmed",
  offline: "hatch",
  no_data: "border border-dashed border-silent",
};

function Swatch({ state }: { state: UptimeState }) {
  return <span className={`h-2.5 w-4 ${SEGMENT[state]}`} aria-hidden />;
}

/**
 * Cameras and info screens: one strip per device with one segment per day of the
 * period, every device on the same dates. On a narrow screen a row stacks: the device
 * name, then its strip at full width, then the note under the strip.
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
  const title = text.uptimeTitle(kind, first, last);

  // Every device on the shared dates: a day the device did not report is "no data".
  const rows = lines.map((line) => {
    const byDay = new Map(line.evidence.days.map((d) => [d.day, d]));
    return { line, days: dates.map((date): UptimeDay => byDay.get(date) ?? { day: date, state: "no_data" }) };
  });
  const hasGaps = rows.some((row) => row.days.some((d) => d.state === "no_data"));

  // Hover on a pointer, tap on a touch screen.
  function show(event: MouseEvent<HTMLSpanElement>, label: string) {
    const box = event.currentTarget.getBoundingClientRect();
    setTip({ x: box.left + box.width / 2, y: box.top, text: label });
  }

  return (
    <EvidencePanel
      title={title}
      legend={
        <>
          <LegendItem swatch={<Swatch state="online" />}>{text.uptimeLabel("online", kind)}</LegendItem>
          <LegendItem swatch={<Swatch state="offline" />}>{text.uptimeLabel("offline", kind)}</LegendItem>
          {hasGaps && <LegendItem swatch={<Swatch state="no_data" />}>{text.uptimeLabel("no_data", kind)}</LegendItem>}
        </>
      }
      table={
        <EvidenceTable
          caption={title}
          dates={dates}
          rows={rows.map(({ line, days }) => ({
            line,
            cells: days.map((day) => text.uptimeLabel(day.state, kind)),
            note: text.uptimeNote(line, kind),
          }))}
        />
      }
    >
      <div
        className="mt-1 grid grid-cols-[20px_minmax(0,1fr)] items-center sm:grid-cols-[max-content_20px_minmax(240px,1fr)_auto]"
        onMouseLeave={() => setTip(null)}
      >
        <span className="hidden sm:block" />
        <span />
        <span className={`${ROW} justify-between text-xs text-paper/60`}>
          <span>{f.day(first)}</span>
          <span>{f.day(last)}</span>
        </span>
        <span className="hidden sm:block" />

        {rows.map(({ line, days }) => (
          <div key={line.id} className="contents">
            <RowLabel line={line} nameClassName="max-sm:col-span-full max-sm:h-auto max-sm:pt-2" />
            <span className={ROW}>
              <span className="flex h-3.5 w-full gap-0.5 overflow-hidden rounded-md">
                {days.map((day) => (
                  <span
                    key={day.day}
                    className={`flex-1 ${SEGMENT[day.state]}`}
                    onMouseEnter={(e) => show(e, text.day(day, kind))}
                    onClick={(e) => show(e, text.day(day, kind))}
                  />
                ))}
              </span>
            </span>
            <RowNote className="col-start-2 pb-1.5 sm:col-start-auto sm:flex sm:h-7 sm:items-center sm:whitespace-nowrap sm:pb-0 sm:pl-3">
              {text.uptimeNote(line, kind)}
            </RowNote>
          </div>
        ))}
      </div>
      <Tooltip tip={tip} on="night" />
    </EvidencePanel>
  );
}
