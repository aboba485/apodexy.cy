"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { AmountChange } from "@/components/AmountChange";
import { Panel, ErrorState, LoadingState } from "@/components/AppShell";
import { FinancedBadge, StatusBadge, VerificationBadge } from "@/components/badges";
import { api } from "@/lib/api";
import type { InvoiceListItem } from "@/lib/api/types";
import { formatPeriod } from "@/lib/format";
import { usePolling } from "@/lib/usePolling";

const awaitingDecision = (inv: InvoiceListItem) => inv.status === "received" || inv.status === "verified";
const awaitingPayment = (inv: InvoiceListItem) => inv.status === "approved" || inv.status === "financed";

/** Needs review first, then fully verified, then approved, closed last. */
function rank(inv: InvoiceListItem): number {
  if (awaitingDecision(inv)) return inv.verification_status === "needs_review" ? 0 : 1;
  if (awaitingPayment(inv)) return 2;
  return 3;
}

function Counter({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className="flex items-baseline gap-2 rounded-xl border border-ink/10 bg-paper px-4 py-3">
      <span className={`text-xl font-semibold tabular-nums ${tone}`}>{value}</span>
      <span className="text-sm text-ink/70">{label}</span>
    </div>
  );
}

export default function OfficerInboxPage() {
  const router = useRouter();
  const { data, error, loading } = usePolling("officer-invoices", () => api.listInvoices());

  if (loading) return <LoadingState />;
  if (!data) return <ErrorState message={error ?? "Could not load invoices."} />;

  const invoices = [...data].sort(
    (a, b) => rank(a) - rank(b) || b.received_at.localeCompare(a.received_at),
  );
  const needsAttention = data.filter((i) => awaitingDecision(i) && i.verification_status === "needs_review").length;
  const fullyVerified = data.filter((i) => awaitingDecision(i) && i.verification_status === "fully_verified").length;
  const toPay = data.filter(awaitingPayment).length;

  return (
    <>
      <h1 className="text-xl font-semibold tracking-tight text-ink">Invoices</h1>
      <p className="mt-1 text-sm text-ink/70">Every invoice is checked against city sensors before it reaches you.</p>

      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        <Counter label="Needs attention" value={needsAttention} tone="text-withheld" />
        <Counter label="Fully verified" value={fullyVerified} tone="text-confirmed" />
        <Counter label="Approved, awaiting payment" value={toPay} tone="text-ink" />
      </div>

      {error && (
        <div className="mt-4">
          <ErrorState message={`Could not refresh: ${error}`} />
        </div>
      )}

      <Panel className="mt-5 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="border-b border-ink/10 bg-limestone text-left text-xs font-semibold text-silent">
                <th className="py-2.5 pl-5 pr-3 font-semibold">Contractor</th>
                <th className="px-3 py-2.5 font-semibold">Invoice no.</th>
                <th className="px-3 py-2.5 font-semibold">Work period</th>
                <th className="px-3 py-2.5 text-right font-semibold">Invoiced → confirmed</th>
                <th className="px-3 py-2.5 font-semibold">Verification</th>
                <th className="py-2.5 pl-3 pr-5 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink/10">
              {invoices.map((inv) => {
                const closed = rank(inv) === 3;
                return (
                  <tr
                    key={inv.id}
                    onClick={() => router.push(`/officer/invoices/${inv.id}`)}
                    className={`cursor-pointer hover:bg-limestone ${closed ? "text-silent" : "text-ink"}`}
                  >
                    <td className="py-3.5 pl-5 pr-3 font-semibold">{inv.contractor.name}</td>
                    <td className="px-3 py-3.5">
                      <Link
                        href={`/officer/invoices/${inv.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="whitespace-nowrap text-xs font-semibold text-ink hover:underline"
                      >
                        {inv.number}
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3.5">{formatPeriod(inv.period_start, inv.period_end)}</td>
                    <td className="px-3 py-3.5 text-right">
                      <AmountChange amount={inv.amount} verified={inv.verified_amount} />
                    </td>
                    <td className="px-3 py-3.5">
                      <VerificationBadge status={inv.status} verification={inv.verification_status} counts={inv.line_counts} />
                    </td>
                    <td className="py-3.5 pl-3 pr-5">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={inv.status} />
                        {inv.status === "financed" && <FinancedBadge />}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}
