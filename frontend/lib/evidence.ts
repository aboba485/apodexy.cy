/** Turns raw evidence into plain-English text. No verdict logic lives here. */

import type { Evidence, EvidenceKind, InvoiceLine, NightReading, NightState, UptimeDay, UptimeState, Verdict } from "./api/types";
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

const NIGHT_LABEL: Record<NightState, string> = { lit: "Lit", dark: "Dark", no_data: "No data" };

/** "62 W", with a non-breaking space so the unit never wraps onto its own line. */
function formatWatts(watts: number): string {
  return `${Math.round(watts)}\u00a0W`;
}

/** Tooltip for one night of a street light: "Night of 21 Nov · Lit · 62 W". */
export function describeNight(night: NightReading): string {
  const watts = night.watts !== undefined ? ` · ${formatWatts(night.watts)}` : "";
  return `Night of ${formatDay(night.night)} · ${NIGHT_LABEL[night.state]}${watts}`;
}

/** The services checked by daily uptime. */
export type UptimeKind = Extract<EvidenceKind, "camera" | "screen">;

/** The city platform calls a working camera "online" and a working info screen "healthy". */
const UPTIME: Record<UptimeKind, { title: string; up: string }> = {
  camera: { title: "Camera uptime", up: "online" },
  screen: { title: "Screen health", up: "healthy" },
};

const capitalise = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** "Camera uptime" or "Screen health": the title of the uptime panel. */
export function uptimeTitle(kind: UptimeKind): string {
  return UPTIME[kind].title;
}

/** Label of a day state for this service: "Online" / "Healthy", "Offline", "No data". */
export function uptimeLabel(state: UptimeState, kind: UptimeKind): string {
  if (state === "online") return capitalise(UPTIME[kind].up);
  return state === "offline" ? "Offline" : "No data";
}

/** Tooltip for one day of a camera or a screen: "9 Nov · Offline". */
export function describeDay(day: UptimeDay, kind: UptimeKind): string {
  return `${formatDay(day.day)} · ${uptimeLabel(day.state, kind)}`;
}

/** Row note in the uptime panel: "11 of 14 days online", "9 of 15 days healthy". */
export function uptimeNote(line: InvoiceLine, kind: UptimeKind): string {
  const days = line.evidence.days;
  const up = days.filter((d) => d.state === "online").length;
  return `${up} of ${days.length} days ${UPTIME[kind].up}`;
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

  if (ev.kind === "bin") {
    if (line.verdict === "confirmed" && ev.pickups.length > 0) {
      const p = ev.pickups[ev.pickups.length - 1];
      return `Emptied on ${formatDay(p.ts)}. Level fell from ${p.level_before}% to ${p.level_after}%.`;
    }
    if (line.verdict === "no_data") {
      return last
        ? `No sensor data since ${formatDate(last)}. The collection cannot be checked.`
        : "No sensor data. The collection cannot be checked.";
    }
    const first = ev.readings[0];
    const latest = ev.readings[ev.readings.length - 1];
    return first && latest && latest.value > first.value
      ? `No pickup in the period. Level rose from ${first.value}% to ${latest.value}%.`
      : "No pickup in the period.";
  }

  if (ev.kind === "camera" || ev.kind === "screen") {
    const days = ev.days.length;
    const up = ev.days.filter((d) => d.state === "online").length;
    if (line.verdict === "no_data") return "No sensor data. The maintenance cannot be checked.";
    if (up === days) return `${uptimeLabel("online", ev.kind)} on all ${days} days of the period.`;
    return `Offline on ${days - up} of ${days} days of the period.`;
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

/** Short note at the end of a problem row in the night panel (street lights), e.g. "4 W, offline". */
export function panelNote(line: InvoiceLine): string | null {
  if (line.verdict === "confirmed") return null;
  const ev = line.evidence;
  if (line.verdict === "no_data") {
    return ev.last_data_ts ? `silent since ${formatDay(ev.last_data_ts)}` : "no sensor data";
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
