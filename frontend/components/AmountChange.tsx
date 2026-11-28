import { formatEUR } from "@/lib/format";

/** "€850.00 → €680.00": invoiced amount, then the amount confirmed by sensors. */
export function AmountChange({ amount, verified }: { amount: number; verified: number }) {
  if (amount === verified) {
    return <span className="font-semibold text-ink">{formatEUR(amount)}</span>;
  }
  return (
    <span className="whitespace-nowrap" title="Invoiced amount, then the amount confirmed by sensors">
      <span className="text-silent">{formatEUR(amount)}</span>
      <span className="px-1.5 text-silent" aria-label="confirmed">
        →
      </span>
      <span className="font-semibold text-ink">{formatEUR(verified)}</span>
    </span>
  );
}
