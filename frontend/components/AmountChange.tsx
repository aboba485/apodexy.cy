import { ArrowRight } from "lucide-react";
import { formatEUR } from "@/lib/format";

/** "€850.00 → €680.00": invoiced amount, then the amount confirmed by sensors. */
export function AmountChange({ amount, verified }: { amount: number; verified: number }) {
  if (amount === verified) {
    return <span className="font-medium tabular-nums text-slate-900">{formatEUR(amount)}</span>;
  }
  return (
    <span
      className="inline-flex items-center gap-1.5 whitespace-nowrap tabular-nums"
      title="Invoiced amount → amount confirmed by sensors"
    >
      <span className="text-slate-500">{formatEUR(amount)}</span>
      <ArrowRight className="h-3.5 w-3.5 text-slate-400" aria-label="confirmed" />
      <span className="font-semibold text-slate-900">{formatEUR(verified)}</span>
    </span>
  );
}
