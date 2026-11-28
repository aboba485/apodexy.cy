import { formatEUR } from "@/lib/format";

interface Props {
  confirmed: number;
  notConfirmed: number;
  noData: number;
}

const SEGMENTS = [
  { key: "confirmed", label: "Confirmed", bar: "bg-emerald-500", dot: "bg-emerald-500" },
  { key: "notConfirmed", label: "Not confirmed", bar: "bg-red-500", dot: "bg-red-500" },
  { key: "noData", label: "No data", bar: "bg-slate-300", dot: "bg-slate-300" },
] as const;

/** One bar for the invoice amount, split by verdict, with a legend. */
export function TotalsBar(props: Props) {
  const total = props.confirmed + props.notConfirmed + props.noData;
  return (
    <div>
      <div
        className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-slate-100"
        role="img"
        aria-label={`Confirmed ${formatEUR(props.confirmed)}, not confirmed ${formatEUR(props.notConfirmed)}, no data ${formatEUR(props.noData)}`}
      >
        {SEGMENTS.map((s) =>
          props[s.key] > 0 && total > 0 ? (
            <div key={s.key} className={s.bar} style={{ width: `${(props[s.key] / total) * 100}%` }} />
          ) : null,
        )}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {SEGMENTS.map((s) => (
          <li
            key={s.key}
            className={`flex items-center gap-1.5 ${props[s.key] > 0 ? "text-slate-700" : "text-slate-400"}`}
          >
            <span className={`h-2.5 w-2.5 rounded-sm ${s.dot}`} aria-hidden />
            {s.label}
            <span className="font-medium tabular-nums">{formatEUR(props[s.key])}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
