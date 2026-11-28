"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { AmountChange } from "@/components/AmountChange";
import { Card, ErrorState, LoadingState } from "@/components/AppShell";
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
    <div className="flex items-baseline gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
      <span className={`text-2xl font-semibold tabular-nums ${tone}`}>{value}</span>
      <span className="text-sm text-slate-600">{label}</span>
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
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Invoices</h1>
      <p className="mt-1 text-sm text-slate-600">Every invoice is checked against city sensors before it reaches you.</p>

      <div className="mt-5 grid gap-3 sm:grid-cols-3">
        <Counter label="Needs attention" value={needsAttention} tone="text-orange-700" />
        <Counter label="Fully verified" value={fullyVerified} tone="text-emerald-700" />
        <Counter label="Approved, awaiting payment" value={toPay} tone="text-sky-700" />
      </div>

      {error && (
        <div className="mt-4">
          <ErrorState message={`Could not refresh: ${error}`} />
        </div>
      )}

      <Card className="mt-5 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <th className="py-2.5 pl-5 pr-3 font-medium">Contractor</th>
                <th className="px-3 py-2.5 font-medium">Invoice no.</th>
                <th className="px-3 py-2.5 font-medium">Work period</th>
                <th className="px-3 py-2.5 text-right font-medium">Invoiced → confirmed</th>
                <th className="px-3 py-2.5 font-medium">Verification</th>
                <th className="py-2.5 pl-3 pr-5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invoices.map((inv) => {
                const closed = rank(inv) === 3;
                return (
                  <tr
                    key={inv.id}
                    onClick={() => router.push(`/officer/invoices/${inv.id}`)}
                    className={`cursor-pointer hover:bg-teal-50/50 ${closed ? "text-slate-500" : "text-slate-900"}`}
                  >
                    <td className="py-3.5 pl-5 pr-3 font-medium">{inv.contractor.name}</td>
                    <td className="px-3 py-3.5">
                      <Link
                        href={`/officer/invoices/${inv.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="whitespace-nowrap font-mono text-[13px] font-medium text-teal-800 hover:underline"
                      >
                        {inv.number}
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3.5">{formatPeriod(inv.period_start, inv.period_end)}</td>
                    <td className="px-3 py-3.5 text-right">
                      <AmountChange amount={inv.amount} verified={inv.verified_amount} />
                    </td>
                    <td className="px-3 py-3.5">
                      <VerificationBadge status={inv.verification_status} />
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
      </Card>
    </>
  );
}
