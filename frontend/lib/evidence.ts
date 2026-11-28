/** Turns raw evidence into plain-English text. No verdict logic lives here. */

import type { Evidence, InvoiceLine, NightReading, Verdict } from "./api/types";
import { formatDate, formatDay, toYmd } from "./format";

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

/** The cutoff is the end of the last day of the work period: that day as YYYY-MM-DD. */
export function cutoffDate(cutoff: number): string {
  return toYmd(cutoff - 60_000);
}

/** Nights that start after the repair deadline: the ones that show whether the repair worked. */
export function nightsAfterCutoff(nights: NightReading[], cutoff: number): NightReading[] {
  const deadline = cutoffDate(cutoff);
  return nights.filter((n) => n.night > deadline);
}

export const NIGHT_LABEL: Record<NightReading["state"], string> = {
  lit: "Lit",
  dark: "Dark",
  no_data: "No data",
};

/** "62 W", with a non-breaking space so the unit never wraps onto its own line. */
function formatWatts(watts: number): string {
  return `${Math.round(watts)}\u00a0W`;
}

/** "Night of 21 Nov · Lit · 62 W" */
export function describeNight(night: NightReading): string {
  const watts = night.watts !== undefined ? ` · ${formatWatts(night.watts)}` : "";
  return `Night of ${formatDay(night.night)} · ${NIGHT_LABEL[night.state]}${watts}`;
}

function isOffline(ev: Evidence): boolean {
  return ev.platform_state?.trim().toLowerCase() === "offline";
}

/** One line of evidence, e.g. "Repaired by 20 Nov · Dark at night after repair · 4 W, offline · last reading 28 Nov". */
export function describeEvidence(line: InvoiceLine): string {
  const ev = line.evidence;
  const last = ev.last_data_ts;
  const deadline = formatDay(cutoffDate(ev.cutoff));

  if (ev.kind === "bin") {
    if (line.verdict === "confirmed" && ev.pickups.length > 0) {
      const p = ev.pickups[ev.pickups.length - 1];
      return `Collected ${formatDay(p.ts)} · fill level ${p.level_before}% → ${p.level_after}%`;
    }
    if (line.verdict === "no_data") {
      return last
        ? `No sensor data since ${formatDate(last)} · collection cannot be checked`
        : "No sensor data · collection cannot be checked";
    }
    return `No collection recorded by ${deadline} · fill level kept rising`;
  }

  if (line.verdict === "no_data") {
    return last
      ? `No sensor data since ${formatDate(last)} · repair cannot be checked`
      : "No sensor data · repair cannot be checked";
  }

  const parts = [`Repaired by ${deadline}`];
  parts.push(line.verdict === "confirmed" ? "Lit at night after repair" : "Dark at night after repair");
  const measured = nightsAfterCutoff(ev.nights, ev.cutoff).filter((n) => n.watts !== undefined);
  const latest = measured[measured.length - 1];
  if (latest?.watts !== undefined) {
    parts.push(`${formatWatts(latest.watts)}${isOffline(ev) ? ", offline" : ""}`);
  } else if (isOffline(ev)) {
    parts.push("offline");
  }
  if (last) parts.push(`last reading ${formatDay(last)}`);
  return parts.join(" · ");
}

/** Raw values behind the verdict, for tooltips only. */
export function rawEvidence(line: InvoiceLine): string {
  const ev = line.evidence;
  const last = ev.last_data_ts ? new Date(ev.last_data_ts).toISOString() : "never";
  const state = ev.platform_state ? ` · state = ${ev.platform_state}` : "";
  return `${line.device_id}: ${ev.latest_value ?? "n/a"} at ${last}${state} · verdict = ${line.verdict}`;
}
