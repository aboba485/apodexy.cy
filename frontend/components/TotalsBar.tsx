import { formatEUR } from "@/lib/format";

interface Props {
  confirmed: number;
  notConfirmed: number;
  noData: number;
}

const SEGMENTS = [
  { key: "confirmed", label: "Confirmed", color: "bg-confirmed" },
  { key: "notConfirmed", label: "Not confirmed", color: "bg-withheld" },
  { key: "noData", label: "No data", color: "bg-silent" },
] as const;

/** One bar for the invoice amount, split by verdict, with a legend. */
export function TotalsBar(props: Props) {
  const total = props.confirmed + props.notConfirmed + props.noData;
  return (
    <div>
      <div
        className="flex h-3 w-full gap-0.5 overflow-hidden rounded-md bg-ink/10"
        role="img"
        aria-label={`Confirmed ${formatEUR(props.confirmed)}, not confirmed ${formatEUR(props.notConfirmed)}, no data ${formatEUR(props.noData)}`}
      >
        {SEGMENTS.map((s) =>
          props[s.key] > 0 && total > 0 ? (
            <div key={s.key} className={s.color} style={{ width: `${(props[s.key] / total) * 100}%` }} />
          ) : null,
        )}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs">
        {SEGMENTS.map((s) => (
          <li key={s.key} className={`flex items-center gap-1.5 ${props[s.key] > 0 ? "text-ink" : "text-silent"}`}>
            <span className={`h-2.5 w-2.5 rounded-full ${s.color}`} aria-hidden />
            {s.label}
            <span className="font-semibold">{formatEUR(props[s.key])}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
