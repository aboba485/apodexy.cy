import { useTranslations } from "next-intl";
import type { Cents } from "@/lib/money";
import { useFormat } from "@/lib/useFormat";

/** "Confirmed €680 of €850": the headline of an invoice card, shared by officer and contractor. */
export function ConfirmedOf({ confirmed, total }: { confirmed: Cents; total: Cents }) {
  const t = useTranslations("common");
  const f = useFormat();
  return (
    <p className="text-5xl font-extrabold tracking-tight text-ink">
      {t.rich("confirmedOf", {
        confirmed: f.eurShort(confirmed),
        total: f.eurShort(total),
        green: (chunks) => <span className="text-confirmed">{chunks}</span>,
        muted: (chunks) => <span className="font-normal text-silent">{chunks}</span>,
      })}
    </p>
  );
}

/** "Invoice lines (10)" above a lines table. */
export function LinesHeading({ count }: { count: number }) {
  const t = useTranslations("common");
  return (
    <h2 className="px-5 pb-1 pt-4 text-base font-semibold text-ink">
      {t.rich("linesHeading", {
        count,
        muted: (chunks) => <span className="font-normal text-silent">{chunks}</span>,
      })}
    </h2>
  );
}
