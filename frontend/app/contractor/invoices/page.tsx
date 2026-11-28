"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { AmountChange } from "@/components/AmountChange";
import { Card, ErrorState, LoadingState } from "@/components/AppShell";
import { AdvanceAvailableBadge, StatusBadge } from "@/components/badges";
import { api, DEMO_CONTRACTOR_ID } from "@/lib/api";
import type { InvoiceListItem } from "@/lib/api/types";
import { formatEUR, formatPeriod } from "@/lib/format";
import { usePolling } from "@/lib/usePolling";

const DAY_MS = 86_400_000;

const advanceOpen = (inv: InvoiceListItem) => inv.status === "approved" && inv.financing?.status === "offered";
const awaitingDecision = (inv: InvoiceListItem) => inv.status === "received" || inv.status === "verified";

/** Advance available first, then awaiting decision, then awaiting payment, closed last. */
function rank(inv: InvoiceListItem): number {
  if (advanceOpen(inv)) return 0;
  if (awaitingDecision(inv)) return 1;
  if (inv.status === "approved" || inv.status === "financed") return 2;
  return 3;
}

/** Money that reached the contractor in the last 30 days: municipality payments and bank advances. */
function receivedLast30Days(invoices: InvoiceListItem[], now: number): number {
  let total = 0;
  for (const inv of invoices) {
    const advance = inv.financing;
    if (advance?.paid_at && now - Date.parse(advance.paid_at) <= 30 * DAY_MS) total += advance.net_amount;
    const p = inv.payment;
    if (p && p.payee === "contractor" && now - Date.parse(p.paid_at) <= 30 * DAY_MS) total += p.amount;
  }
  return total;
}

function SummaryCard({ label, value, hint, primary }: { label: string; value: string; hint: string; primary?: boolean }) {
  return (
    <div
      className={`rounded-xl border p-5 shadow-sm ${
        primary ? "border-indigo-200 bg-indigo-600 text-white" : "border-slate-200 bg-white text-slate-900"
      }`}
    >
      <p className={`text-sm ${primary ? "text-indigo-100" : "text-slate-500"}`}>{label}</p>
      <p className={`mt-1 font-semibold tabular-nums tracking-tight ${primary ? "text-4xl" : "text-2xl"}`}>{value}</p>
      <p className={`mt-1 text-xs ${primary ? "text-indigo-100" : "text-slate-500"}`}>{hint}</p>
    </div>
  );
}

export default function ContractorInvoicesPage() {
  const router = useRouter();
  // The clock is read with each fetch, not during render, so the page shell stays static.
  const { data: result, error, loading } = usePolling("contractor-invoices", async () => ({
    invoices: await api.listContractorInvoices(DEMO_CONTRACTOR_ID),
    fetchedAt: Date.now(),
  }));

  if (loading) return <LoadingState />;
  if (!result) return <ErrorState message={error ?? "Could not load invoices."} />;
  const data = result.invoices;

  const invoices = [...data].sort((a, b) => rank(a) - rank(b) || b.received_at.localeCompare(a.received_at));
  const availableToday = data.filter(advanceOpen).reduce((s, i) => s + (i.financing?.net_amount ?? 0), 0);
  const awaitingPayment = data
    .filter((i) => i.status === "approved")
    .reduce((s, i) => s + (i.approved_amount ?? i.verified_amount), 0);
  const paidRecently = receivedLast30Days(data, result.fetchedAt);

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">My invoices</h1>
      <p className="mt-1 text-sm text-slate-600">Customer: Nicosia Municipality</p>

      <div className="mt-5 grid gap-3 md:grid-cols-3">
        <SummaryCard
          primary
          label="Available today"
          value={formatEUR(availableToday)}
          hint={availableToday > 0 ? "Advance from Bank of Cyprus on approved invoices" : "No advance offers right now"}
        />
        <SummaryCard
          label="Awaiting payment from the municipality"
          value={formatEUR(awaitingPayment)}
          hint="Approved, not yet paid"
        />
        <SummaryCard label="Paid in the last 30 days" value={formatEUR(paidRecently)} hint="Payments and advances received" />
      </div>

      {error && (
        <div className="mt-4">
          <ErrorState message={`Could not refresh: ${error}`} />
        </div>
      )}

      <Card className="mt-5 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <th className="py-2.5 pl-5 pr-3 font-medium">Invoice no.</th>
                <th className="px-3 py-2.5 font-medium">Contract</th>
                <th className="px-3 py-2.5 font-medium">Work period</th>
                <th className="px-3 py-2.5 text-right font-medium">Invoiced → confirmed</th>
                <th className="py-2.5 pl-3 pr-5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {invoices.map((inv) => {
                const closed = rank(inv) === 3;
                return (
                  <tr
                    key={inv.id}
                    onClick={() => router.push(`/contractor/invoices/${inv.id}`)}
                    className={`cursor-pointer hover:bg-indigo-50/40 ${closed ? "text-slate-500" : "text-slate-900"}`}
                  >
                    <td className="py-3.5 pl-5 pr-3">
                      <Link
                        href={`/contractor/invoices/${inv.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="whitespace-nowrap font-mono text-[13px] font-medium text-teal-800 hover:underline"
                      >
                        {inv.number}
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3.5">{inv.contract_number}</td>
                    <td className="whitespace-nowrap px-3 py-3.5">{formatPeriod(inv.period_start, inv.period_end)}</td>
                    <td className="px-3 py-3.5 text-right">
                      {awaitingDecision(inv) ? (
                        // The sensor result is shown only after the municipality decides.
                        <span className="font-medium tabular-nums">{formatEUR(inv.amount)}</span>
                      ) : (
                        <AmountChange amount={inv.amount} verified={inv.verified_amount} />
                      )}
                    </td>
                    <td className="py-3.5 pl-3 pr-5">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <StatusBadge status={inv.status} />
                        {advanceOpen(inv) && inv.financing && (
                          <AdvanceAvailableBadge amount={formatEUR(inv.financing.net_amount)} />
                        )}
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
