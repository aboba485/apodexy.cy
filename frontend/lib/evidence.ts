/** Turns raw evidence into plain-English text. No verdict logic lives here. */

import type { Evidence, EvidenceKind, InvoiceLine, NightReading, Verdict } from "./api/types";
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

/**
 * Nights that show whether the repair worked. A repair due by 20 Nov must show
 * from the night of 20 Nov on: that night and every later one.
 */
export function nightsAfterCutoff(nights: NightReading[], cutoff: number): NightReading[] {
  const deadline = cutoffDate(cutoff);
  return nights.filter((n) => n.night >= deadline);
}

/** The date axis shared by every line of an invoice in the night panel and the lines table. */
export interface NightAxis {
  kind: EvidenceKind;
  dates: string[];
  /** The repair deadline as YYYY-MM-DD. */
  deadline: string;
  /** Index of the first night that must be lit; the deadline line is drawn before it. -1 = no line. */
  firstAfter: number;
}

export function nightAxis(lines: InvoiceLine[]): NightAxis | null {
  const dotted = lines.filter((l) => l.evidence.kind !== "bin" && l.evidence.nights.length > 0);
  if (dotted.length === 0) return null;
  const longest = dotted.reduce((a, b) => (b.evidence.nights.length > a.evidence.nights.length ? b : a)).evidence;
  const dates = longest.nights.map((n) => n.night);
  const deadline = cutoffDate(longest.cutoff);
  const index = longest.kind === "light" ? dates.findIndex((d) => d >= deadline) : -1;
  return { kind: longest.kind, dates, deadline, firstAfter: index > 0 ? index : -1 };
}

const STATE_LABEL: Record<"light" | "screen", Record<NightReading["state"], string>> = {
  light: { lit: "Lit", dark: "Dark", no_data: "No data" },
  screen: { lit: "Online", dark: "Offline", no_data: "No data" },
};

/** "62 W", with a non-breaking space so the unit never wraps onto its own line. */
function formatWatts(watts: number): string {
  return `${Math.round(watts)} W`;
}

/** Tooltip for one dot: "Night of 21 Nov · Lit · 62 W", or "21 Nov · Online" for a screen. */
export function describeNight(night: NightReading, kind: EvidenceKind = "light"): string {
  if (kind === "screen") return `${formatDay(night.night)} · ${STATE_LABEL.screen[night.state]}`;
  const watts = night.watts !== undefined ? ` · ${formatWatts(night.watts)}` : "";
  return `Night of ${formatDay(night.night)} · ${STATE_LABEL.light[night.state]}${watts}`;
}

function isOffline(ev: Evidence): boolean {
  return ev.platform_state?.trim().toLowerCase() === "offline";
}

/** Latest measured power draw after the repair deadline, if any. */
function wattsAfterRepair(ev: Evidence): number | undefined {
  const measured = nightsAfterCutoff(ev.nights, ev.cutoff).filter((n) => n.watts !== undefined);
  return measured[measured.length - 1]?.watts;
}

/** One plain-English sentence or two of evidence per line. */
export function describeEvidence(line: InvoiceLine): string {
  const ev = line.evidence;
  const last = ev.last_data_ts;
  const deadline = formatDay(cutoffDate(ev.cutoff));

  if (ev.kind === "bin") {
    if (line.verdict === "confirmed" && ev.pickups.length > 0) {
      const p = ev.pickups[ev.pickups.length - 1];
      return `Collected on ${formatDay(p.ts)}. Fill level fell from ${p.level_before}% to ${p.level_after}%.`;
    }
    if (line.verdict === "no_data") {
      return last
        ? `No sensor data since ${formatDate(last)}. The collection cannot be checked.`
        : "No sensor data. The collection cannot be checked.";
    }
    return `No collection recorded by ${deadline}. The fill level kept rising.`;
  }

  if (ev.kind === "screen") {
    const days = ev.nights.length;
    const offline = ev.nights.filter((n) => n.state === "dark").length;
    if (line.verdict === "no_data") return "No sensor data. The maintenance cannot be checked.";
    if (offline === 0) return `Online on all ${days} days of the period.`;
    return `Offline on ${offline} of ${days} days of the period.`;
  }

  if (line.verdict === "no_data") {
    return last
      ? `No sensor data since ${formatDate(last)}. The repair cannot be checked.`
      : "No sensor data. The repair cannot be checked.";
  }

  const after = nightsAfterCutoff(ev.nights, ev.cutoff);
  const wanted = line.verdict === "confirmed" ? "lit" : "dark";
  const matching = after.filter((n) => n.state === wanted).length;
  const word = wanted === "lit" ? "Lit" : "Dark";
  const first =
    matching === after.length
      ? `${word} every night after the repair.`
      : `${word} on ${matching} of ${after.length} nights after the repair.`;
  const watts = wattsAfterRepair(ev);
  if (watts === undefined) return isOffline(ev) ? `${first} Platform reports offline.` : first;
  return `${first} Draws ${formatWatts(watts)}${isOffline(ev) ? ", platform reports offline" : ""}.`;
}

/** Short note shown at the end of a problem row in the night panel, e.g. "4 W, offline". */
export function panelNote(line: InvoiceLine): string | null {
  if (line.verdict === "confirmed") return null;
  const ev = line.evidence;
  if (line.verdict === "no_data") {
    return ev.last_data_ts ? `silent since ${formatDay(ev.last_data_ts)}` : "no sensor data";
  }
  if (ev.kind === "bin") return "no collection";
  if (ev.kind === "screen") {
    const offline = ev.nights.filter((n) => n.state === "dark").length;
    return `offline ${offline} of ${ev.nights.length} days`;
  }
  const watts = wattsAfterRepair(ev);
  const parts = [];
  if (watts !== undefined) parts.push(formatWatts(watts));
  if (isOffline(ev)) parts.push("offline");
  return parts.length ? parts.join(", ") : "dark at night";
}

/** Raw values behind the verdict, for tooltips only. */
export function rawEvidence(line: InvoiceLine): string {
  const ev = line.evidence;
  const last = ev.last_data_ts ? new Date(ev.last_data_ts).toISOString() : "never";
  const state = ev.platform_state ? ` · state = ${ev.platform_state}` : "";
  return `${line.device_id}: ${ev.latest_value ?? "n/a"} at ${last}${state} · verdict = ${line.verdict}`;
}
