import { useTranslations } from "next-intl";
import type { NightState, ServiceType, VerdictCounts } from "@/lib/api/types";
import { DeviceGlyph, type DeviceStatus } from "./DeviceGlyph";

const NIGHT: Record<NightState, DeviceStatus> = { lit: "working", dark: "not_working", no_data: "no_data" };

/**
 * A street light on one night: lit, dark or no data. Used by the night panel and the wordmark.
 * A dark night is a paper ring, not the amber outline other glyphs use: the dark lamp is the
 * key demo moment and must read as "off" at a glance, where a faint amber ring reads as "dim".
 */
export function Dot({ state, size }: { state: NightState; size?: number }) {
  const color = state === "dark" ? "var(--color-paper)" : undefined;
  return <DeviceGlyph service="lighting" status={NIGHT[state]} size={size} color={color} />;
}

/** Per verdict: the glyph status and the colour it is drawn in on paper. */
const LINE_GLYPH: { key: keyof VerdictCounts; status: DeviceStatus; color: string }[] = [
  { key: "not_confirmed", status: "not_working", color: "var(--color-withheld)" },
  { key: "no_data", status: "no_data", color: "var(--color-silent)" },
  { key: "confirmed", status: "working", color: "var(--color-confirmed)" },
];

/**
 * One glyph per invoice line, problems first. Drawn directly on paper: the shape is the
 * service, the colour and fill carry the verdict.
 */
export function LineGlyphs({ service, counts, size = 8 }: { service: ServiceType; counts: VerdictCounts; size?: number }) {
  const t = useTranslations("lineGlyphs");
  const glyphs = LINE_GLYPH.flatMap(({ key, status, color }) =>
    Array.from({ length: counts[key] }, () => ({ status, color })),
  );
  return (
    <span
      role="img"
      aria-label={t("label", {
        confirmed: counts.confirmed,
        total: glyphs.length,
        notConfirmed: counts.not_confirmed,
        noData: counts.no_data,
      })}
      className="inline-flex items-center gap-[3px] whitespace-nowrap"
    >
      {glyphs.map((glyph, i) => (
        <DeviceGlyph key={i} service={service} status={glyph.status} size={size} color={glyph.color} />
      ))}
    </span>
  );
}
