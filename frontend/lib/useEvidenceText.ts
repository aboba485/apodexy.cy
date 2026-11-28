import { useTranslations } from "next-intl";
import { useMemo } from "react";
import type { InvoiceLine, NightReading, UptimeDay, UptimeState } from "./api/types";
import { isOffline, nightsAfterCutoff, wattsAfterRepair, type UptimeKind } from "./evidence";
import { useFormat } from "./useFormat";

/** Evidence in words, in the language of the page: sentences, row notes and tooltips. */
export function useEvidenceText() {
  const t = useTranslations("evidence");
  const f = useFormat();

  return useMemo(() => {
    const uptimeLabel = (state: UptimeState, kind: UptimeKind): string => {
      if (state === "online") return t(`uptime.${kind}.online`);
      return state === "offline" ? t("uptime.offline") : t("uptime.noData");
    };

    return {
      /** Tooltip for one night of a street light: "Night of 21 Nov · Lit · 62 W". */
      night(night: NightReading): string {
        const values = { date: f.day(night.night), state: t(`nightState.${night.state}`) };
        return night.watts === undefined
          ? t("night", values)
          : t("nightWatts", { ...values, watts: Math.round(night.watts) });
      },

      /** One night as a table cell for screen readers: "Lit, 62 W". */
      nightCell(night: NightReading): string {
        const state = t(`nightState.${night.state}`);
        return night.watts === undefined ? state : `${state}, ${t("watts", { watts: Math.round(night.watts) })}`;
      },

      /** Short note at the end of a problem row in the night panel, e.g. "4 W, offline". */
      panelNote(line: InvoiceLine): string | null {
        if (line.verdict === "confirmed") return null;
        const ev = line.evidence;
        if (line.verdict === "no_data") {
          return ev.last_data_ts ? t("note.silentSince", { date: f.day(ev.last_data_ts) }) : t("note.noSensorData");
        }
        const watts = wattsAfterRepair(ev);
        const offline = isOffline(ev);
        if (watts !== undefined) return offline ? t("note.wattsOffline", { watts }) : t("note.watts", { watts });
        return offline ? t("note.offline") : t("note.dark");
      },

      uptimeLabel,

      /** "Camera uptime, 1–14 Nov 2026" */
      uptimeTitle(kind: UptimeKind, start: string, end: string): string {
        return t(`uptime.${kind}.title`, { period: f.period(start, end) });
      },

      /** Tooltip for one day of a camera or a screen: "9 Nov · Offline". */
      day(day: UptimeDay, kind: UptimeKind): string {
        return t("uptime.day", { date: f.day(day.day), state: uptimeLabel(day.state, kind) });
      },

      /** Row note in the uptime panel: "11 of 14 days online". */
      uptimeNote(line: InvoiceLine, kind: UptimeKind): string {
        const days = line.evidence.days;
        const up = days.filter((d) => d.state === "online").length;
        return t(`uptime.${kind}.note`, { up, total: days.length });
      },

      /** One or two plain sentences of evidence per line: the checker's own reason when it gives one. */
      describe(line: InvoiceLine): string {
        if (line.reason) return line.reason;
        const ev = line.evidence;
        const last = ev.last_data_ts;

        if (ev.kind === "bin") {
          if (line.verdict === "confirmed" && ev.pickups.length > 0) {
            const p = ev.pickups[ev.pickups.length - 1];
            return t("bin.emptied", { date: f.day(p.ts), before: p.level_before, after: p.level_after });
          }
          if (line.verdict === "no_data") {
            return last ? t("bin.noDataSince", { date: f.date(last) }) : t("bin.noData");
          }
          const first = ev.readings[0];
          const latest = ev.readings[ev.readings.length - 1];
          return first && latest && latest.value > first.value
            ? t("bin.noPickupRose", { first: first.value, last: latest.value })
            : t("bin.noPickup");
        }

        if (ev.kind === "camera" || ev.kind === "screen") {
          const days = ev.days.length;
          const up = ev.days.filter((d) => d.state === "online").length;
          if (line.verdict === "no_data") return t("uptime.noSensorData");
          if (up === days) return t(`uptime.${ev.kind}.allUp`, { days });
          return t("uptime.someDown", { down: days - up, days });
        }

        if (line.verdict === "no_data") {
          return last ? t("light.noDataSince", { date: f.date(last) }) : t("light.noData");
        }
        const after = nightsAfterCutoff(ev.nights, ev.cutoff);
        // Nothing to count yet: "every night" about zero nights would be a false claim.
        if (after.length === 0) return t("light.noNightsYet");
        const lit = line.verdict === "confirmed";
        const count = after.filter((n) => n.state === (lit ? "lit" : "dark")).length;
        const all = count === after.length;
        const first = lit
          ? all
            ? t("light.litAll")
            : t("light.litSome", { count, total: after.length })
          : all
            ? t("light.darkAll")
            : t("light.darkSome", { count, total: after.length });
        const watts = wattsAfterRepair(ev);
        const offline = isOffline(ev);
        if (watts === undefined) return offline ? `${first} ${t("light.offline")}` : first;
        return `${first} ${offline ? t("light.drawsOffline", { watts }) : t("light.draws", { watts })}`;
      },
    };
  }, [t, f]);
}
