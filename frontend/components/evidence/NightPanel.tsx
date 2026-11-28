"use client";

import { useTranslations } from "next-intl";
import { useState, type CSSProperties, type MouseEvent } from "react";
import type { InvoiceLine, NightReading } from "@/lib/api/types";
import { cutoffDate } from "@/lib/evidence";
import { useEvidenceText } from "@/lib/useEvidenceText";
import { useFormat } from "@/lib/useFormat";
import { Dot } from "../Dots";
import { EvidencePanel, EvidenceTable, LegendItem, ROW, RowLabel, RowNote } from "./panel";
import { Tooltip, type Tip } from "./Tooltip";

/** One date on the axis: the day over its month, so every column carries both ("30" / "Nov", "1" / "Dec"). */
function AxisDate({ date, className = "" }: { date: string; className?: string }) {
  const { day, month } = useFormat().dayAndMonth(date);
  return (
    <span className={`flex h-9 flex-col items-center justify-center text-xs leading-4 text-paper/60 ${className}`}>
      <span>{day}</span>
      <span>{month}</span>
    </span>
  );
}

/**
 * Street lights: one dot per night, every line on one shared date axis, with the
 * repair deadline as a single line through all rows. `animate` lights the dots up
 * left to right once, on mount.
 */
export function NightPanel({ lines, animate }: { lines: InvoiceLine[]; animate: boolean }) {
  const t = useTranslations("evidence");
  const f = useFormat();
  const text = useEvidenceText();
  const [tip, setTip] = useState<Tip | null>(null);
  if (lines.length === 0) return null;

  const longest = lines.reduce((a, b) => (b.evidence.nights.length > a.evidence.nights.length ? b : a));
  const dates = longest.evidence.nights.map((n) => n.night);
  if (dates.length === 0) return null;
  const deadline = cutoffDate(longest.evidence.cutoff);
  const firstAfter = dates.findIndex((d) => d > deadline);
  const hasDeadline = firstAfter > 0;
  const edge = (i: number) => (hasDeadline && i === firstAfter ? "border-l border-paper/60" : "");
  const title = t("nights", { period: f.period(dates[0], dates[dates.length - 1]) });

  // Every line on the shared axis: a night the device did not report is "no data".
  const rows = lines.map((line) => {
    const byNight = new Map(line.evidence.nights.map((n) => [n.night, n]));
    return { line, nights: dates.map((date): NightReading => byNight.get(date) ?? { night: date, state: "no_data" }) };
  });

  // Hover on a pointer, tap on a touch screen.
  function show(event: MouseEvent<HTMLSpanElement>, label: string) {
    const box = event.currentTarget.getBoundingClientRect();
    setTip({ x: box.left + box.width / 2, y: box.top, text: label });
  }

  const grid: CSSProperties = {
    gridTemplateColumns: `max-content 20px repeat(${dates.length}, minmax(30px, 1fr)) auto`,
    // The whole panel lights up in about 1.6 s: the last column starts at 1.28 s and fades for 0.32 s.
    ["--step" as string]: `${Math.round(1280 / Math.max(1, dates.length - 1))}ms`,
  };

  return (
    <EvidencePanel
      title={title}
      className={animate ? "light-up" : ""}
      legend={
        <>
          <LegendItem swatch={<Dot state="lit" size={10} />}>{t("litAtNight")}</LegendItem>
          <LegendItem swatch={<Dot state="dark" size={10} />}>{t("darkAtNight")}</LegendItem>
          <LegendItem swatch={<Dot state="no_data" size={10} />}>{t("noData")}</LegendItem>
        </>
      }
      table={
        <EvidenceTable
          caption={hasDeadline ? `${title}. ${t("deadline", { date: f.day(deadline) })}` : title}
          dates={dates}
          rows={rows.map(({ line, nights }) => ({ line, cells: nights.map(text.nightCell), note: text.panelNote(line) }))}
        />
      }
    >
      <div className="mt-1 grid items-center overflow-x-auto" style={grid} onMouseLeave={() => setTip(null)}>
        <span />
        <span />
        {dates.map((date, i) => (
          <AxisDate key={date} date={date} className={edge(i)} />
        ))}
        <span />

        {rows.map(({ line, nights }) => (
          <div key={line.id} className="contents">
            <RowLabel line={line} />
            {nights.map((night, i) => (
              <span
                key={night.night}
                className={`${ROW} justify-center ${edge(i)}`}
                style={{ ["--col" as string]: i }}
                onMouseEnter={(e) => show(e, text.night(night))}
                onClick={(e) => show(e, text.night(night))}
              >
                <Dot state={night.state} />
              </span>
            ))}
            <RowNote>{text.panelNote(line)}</RowNote>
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
              {t("deadline", { date: f.day(deadline) })}
            </span>
          </>
        )}
      </div>
      <Tooltip tip={tip} on="night" />
    </EvidencePanel>
  );
}
