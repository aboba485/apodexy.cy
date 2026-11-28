import { useTranslations } from "next-intl";
import type { Cents } from "@/lib/money";
import { useFormat } from "@/lib/useFormat";

/** "€850.00 → €680.00": invoiced amount, then the amount confirmed by sensors. */
export function AmountChange({ amount, verified }: { amount: Cents; verified: Cents }) {
  const t = useTranslations("amountChange");
  const f = useFormat();
  if (amount === verified) {
    return <span className="font-semibold text-ink">{f.eur(amount)}</span>;
  }
  return (
    <span className="whitespace-nowrap" title={t("title")}>
      <span className="text-muted">{f.eur(amount)}</span>
      <span className="px-1.5 text-muted" aria-hidden>
        →
      </span>
      <span className="sr-only">{t("arrow")} </span>
      <span className="font-semibold text-ink">{f.eur(verified)}</span>
    </span>
  );
}
