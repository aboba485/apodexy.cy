import { useTranslations } from "next-intl";
import type { Verdict } from "@/lib/api/types";
import { add, share, type Cents } from "@/lib/money";
import { useFormat } from "@/lib/useFormat";

const SEGMENTS: { verdict: Verdict; color: string }[] = [
  { verdict: "confirmed", color: "bg-confirmed" },
  { verdict: "not_confirmed", color: "bg-withheld" },
  { verdict: "no_data", color: "bg-silent" },
];

/** One bar for the invoice amount, split by verdict, with a legend. */
export function TotalsBar({ amounts }: { amounts: Record<Verdict, Cents> }) {
  const t = useTranslations("totals");
  const tv = useTranslations("verdict");
  const f = useFormat();
  const total = add(amounts.confirmed, amounts.not_confirmed, amounts.no_data);
  return (
    <div>
      <div
        className="flex h-3 w-full gap-0.5 overflow-hidden rounded-md bg-ink/10"
        role="img"
        aria-label={t("label", {
          confirmed: f.eur(amounts.confirmed),
          notConfirmed: f.eur(amounts.not_confirmed),
          noData: f.eur(amounts.no_data),
        })}
      >
        {SEGMENTS.map((s) =>
          amounts[s.verdict] > 0 ? (
            <div key={s.verdict} className={s.color} style={{ width: `${share(amounts[s.verdict], total) * 100}%` }} />
          ) : null,
        )}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {SEGMENTS.map((s) => (
          <li
            key={s.verdict}
            className={`flex items-center gap-1.5 ${amounts[s.verdict] > 0 ? "text-ink" : "text-silent"}`}
          >
            <span className={`h-2.5 w-2.5 rounded-full ${s.color}`} aria-hidden />
            {tv(s.verdict)}
            <span className="font-semibold">{f.eur(amounts[s.verdict])}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
