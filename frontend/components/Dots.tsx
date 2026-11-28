import type { CSSProperties } from "react";
import type { NightState, VerdictCounts } from "@/lib/api/types";

const DOT_CLASS: Record<NightState, string> = {
  lit: "dot dot-lit",
  dark: "dot dot-dark",
  no_data: "dot dot-none",
};

/** The lamp-light dot: lit = warm glow, dark = empty ring, no data = dashed ring. Use on `night` only. */
export function Dot({ state, size, className = "" }: { state: NightState; size?: number; className?: string }) {
  const style = size ? ({ "--dot": `${size}px` } as CSSProperties) : undefined;
  return <span className={`${DOT_CLASS[state]} ${className}`} style={style} aria-hidden />;
}

/** One tiny dot per invoice line, problems first, so a problem invoice shows at a glance. */
export function LineDots({ counts }: { counts: VerdictCounts }) {
  const dots: NightState[] = [
    ...Array<NightState>(counts.not_confirmed).fill("dark"),
    ...Array<NightState>(counts.no_data).fill("no_data"),
    ...Array<NightState>(counts.confirmed).fill("lit"),
  ];
  const total = dots.length;
  return (
    <span
      role="img"
      aria-label={`${counts.confirmed} of ${total} lines confirmed, ${counts.not_confirmed} not confirmed, ${counts.no_data} with no data`}
      className="inline-flex items-center gap-[3px] rounded-md bg-night px-2 py-1.5"
    >
      {dots.map((state, i) => (
        <Dot key={i} state={state} size={7} />
      ))}
    </span>
  );
}
