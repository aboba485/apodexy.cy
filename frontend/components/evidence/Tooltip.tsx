/** Where a hover tooltip sits (viewport coordinates) and what it says. */
export interface Tip {
  x: number;
  y: number;
  text: string;
}

const SURFACE = {
  /** On the night panel: a paper tooltip. */
  night: "bg-paper text-ink",
  /** On paper: a night tooltip. */
  paper: "bg-night text-paper",
} as const;

/** Small hover tooltip for evidence charts. Rendered fixed, so it is never clipped by a scrolling panel. */
export function Tooltip({ tip, on }: { tip: Tip | null; on: keyof typeof SURFACE }) {
  if (!tip) return null;
  return (
    <span
      role="tooltip"
      className={`pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-md px-2 py-1 text-xs font-semibold ${SURFACE[on]}`}
      style={{ left: tip.x, top: tip.y - 8 }}
    >
      {tip.text}
    </span>
  );
}
