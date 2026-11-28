/** Facts derived from raw evidence. No verdict logic and no wording live here: see useEvidenceText. */

import type { Evidence, EvidenceKind, InvoiceLine, NightReading, Verdict } from "./api/types";
import { toYmd } from "./format";
import { add, ZERO, type Cents } from "./money";

export const VERDICT_ORDER: Record<Verdict, number> = {
  not_confirmed: 0,
  no_data: 1,
  confirmed: 2,
};

/** The services checked by daily uptime. */
export type UptimeKind = Extract<EvidenceKind, "camera" | "screen">;

/** Unconfirmed lines first, then by device ID. */
export function sortLines(lines: InvoiceLine[]): InvoiceLine[] {
  return [...lines].sort(
    (a, b) =>
      VERDICT_ORDER[a.verdict] - VERDICT_ORDER[b.verdict] ||
      a.device_id.localeCompare(b.device_id, "en", { numeric: true }),
  );
}

export function amountsByVerdict(lines: InvoiceLine[]): Record<Verdict, Cents> {
  const totals: Record<Verdict, Cents> = { confirmed: ZERO, not_confirmed: ZERO, no_data: ZERO };
  for (const line of lines) totals[line.verdict] = add(totals[line.verdict], line.amount);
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

export function isOffline(ev: Evidence): boolean {
  return ev.platform_state?.trim().toLowerCase() === "offline";
}

/** Latest measured power draw after the repair deadline, rounded to whole watts, if any. */
export function wattsAfterRepair(ev: Evidence): number | undefined {
  const measured = nightsAfterCutoff(ev.nights, ev.cutoff).filter((n) => n.watts !== undefined);
  const watts = measured[measured.length - 1]?.watts;
  return watts === undefined ? undefined : Math.round(watts);
}

/** Raw values behind the verdict, for tooltips only. API field names, deliberately not translated. */
export function rawEvidence(line: InvoiceLine): string {
  const ev = line.evidence;
  const last = ev.last_data_ts ? new Date(ev.last_data_ts).toISOString() : "never";
  const state = ev.platform_state ? ` · state = ${ev.platform_state}` : "";
  return `${line.device_id}: ${ev.latest_value ?? "n/a"} at ${last}${state} · verdict = ${line.verdict}`;
}
