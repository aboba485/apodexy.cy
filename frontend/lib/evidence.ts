/** Turns raw evidence into plain-English text. No verdict logic lives here. */

import type { Evidence, InvoiceLine, Reading, Verdict } from "./api/types";
import { formatDate, formatDay } from "./format";

export const VERDICT_ORDER: Record<Verdict, number> = {
  not_confirmed: 0,
  no_data: 1,
  confirmed: 2,
};

/** Unconfirmed lines first, then by device ID. */
export function sortLines(lines: InvoiceLine[]): InvoiceLine[] {
  return [...lines].sort(
    (a, b) =>
      VERDICT_ORDER[a.verdict] - VERDICT_ORDER[b.verdict] ||
      a.device_id.localeCompare(b.device_id, "en", { numeric: true }),
  );
}

export function amountsByVerdict(lines: InvoiceLine[]): Record<Verdict, number> {
  const totals: Record<Verdict, number> = { confirmed: 0, not_confirmed: 0, no_data: 0 };
  for (const line of lines) totals[line.verdict] += line.amount;
  return totals;
}

export function isLampOn(value: Reading["value"]): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value > 0;
  return ["true", "1", "on"].includes(value.trim().toLowerCase());
}

export interface PickupPoint {
  ts: number;
  before: number;
  after: number;
}

/** A pickup is a sharp drop in fill level between two consecutive readings. */
export function findPickups(readings: Reading[], minDrop = 30): PickupPoint[] {
  const pickups: PickupPoint[] = [];
  for (let i = 1; i < readings.length; i++) {
    const before = Number(readings[i - 1].value);
    const after = Number(readings[i].value);
    if (Number.isFinite(before) && Number.isFinite(after) && before - after >= minDrop) {
      pickups.push({ ts: readings[i].ts, before, after });
    }
  }
  return pickups;
}

/** The cutoff is the end of the last day of the period: name that day. */
function cutoffDay(evidence: Evidence): string {
  return formatDay(evidence.cutoff - 60_000);
}

/** One line of evidence, e.g. "Repaired by 20 Nov · Lamp OFF after repair · last reading 26 Nov". */
export function describeEvidence(line: InvoiceLine): string {
  const ev = line.evidence;
  const last = ev.last_data_ts;

  if (ev.kind === "bin") {
    const pickups = findPickups(ev.readings);
    if (line.verdict === "confirmed" && pickups.length > 0) {
      const p = pickups[pickups.length - 1];
      return `Collected ${formatDay(p.ts)} · fill level ${p.before}% → ${p.after}%`;
    }
    if (line.verdict === "no_data") {
      return last ? `No sensor data since ${formatDate(last)} · collection cannot be checked` : "No sensor data · collection cannot be checked";
    }
    return `No collection recorded by ${cutoffDay(ev)} · fill level kept rising`;
  }

  if (line.verdict === "no_data") {
    return last
      ? `No sensor data since ${formatDate(last)} · repair cannot be checked`
      : "No sensor data · repair cannot be checked";
  }
  const state = line.verdict === "confirmed" ? "Lamp ON after repair" : "Lamp OFF after repair";
  const lastText = last ? ` · last reading ${formatDay(last)}` : "";
  return `Repaired by ${cutoffDay(ev)} · ${state}${lastText}`;
}

/** Raw values behind the verdict, for tooltips only. */
export function rawEvidence(line: InvoiceLine): string {
  const ev = line.evidence;
  const key = ev.kind === "bin" ? "level" : "last_lamp_status";
  const last = ev.last_data_ts ? new Date(ev.last_data_ts).toISOString() : "never";
  return `${line.device_id}: ${key} = ${ev.latest_value ?? "n/a"} at ${last} · verdict = ${line.verdict} · ${ev.readings.length} readings in window`;
}
