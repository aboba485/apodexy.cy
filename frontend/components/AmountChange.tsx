import { useTranslations } from "next-intl";
import { useFormat } from "@/lib/useFormat";

/** "€850.00 → €680.00": invoiced amount, then the amount confirmed by sensors. */
export function AmountChange({ amount, verified }: { amount: number; verified: number }) {
  const t = useTranslations("amountChange");
  const f = useFormat();
  if (amount === verified) {
    return <span className="font-semibold text-ink">{f.eur(amount)}</span>;
  }
  return (
    <span className="whitespace-nowrap" title={t("title")}>
      <span className="text-silent">{f.eur(amount)}</span>
      <span className="px-1.5 text-silent" aria-label={t("arrow")}>
        →
      </span>
      <span className="font-semibold text-ink">{f.eur(verified)}</span>
    </span>
  );
}
