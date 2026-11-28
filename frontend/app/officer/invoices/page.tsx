"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { AmountChange } from "@/components/AmountChange";
import { ErrorState, LoadingState } from "@/components/AppShell";
import { FinancedBadge, StatusBadge, VerificationBadge } from "@/components/badges";
import { LineGlyphs } from "@/components/Dots";
import { ServiceIcon } from "@/components/services";
import { api } from "@/lib/api";
import type { InvoiceListItem } from "@/lib/api/types";
import { currentMonth, formatEURRound, formatMonthName, formatPeriod, plural, toYmd } from "@/lib/format";
import { usePolling } from "@/lib/usePolling";

const awaitingDecision = (inv: InvoiceListItem) => inv.status === "received" || inv.status === "verified";
const awaitingPayment = (inv: InvoiceListItem) => inv.status === "approved" || inv.status === "financed";

/** Needs review first, then fully verified, then approved, closed last. */
function rank(inv: InvoiceListItem): number {
  if (awaitingDecision(inv)) return inv.verification_status === "needs_review" ? 0 : 1;
  if (awaitingPayment(inv)) return 2;
  return 3;
}

function Figure({ value, label, tone = "text-ink" }: { value: string; label: string; tone?: string }) {
  return (
    <p className="flex items-baseline gap-2 whitespace-nowrap">
      <span className={`text-xl font-extrabold tracking-tight ${tone}`}>{value}</span>
      <span className="text-sm text-ink/70">{label}</span>
    </p>
  );
}

/** One strip for the month: invoices received, invoiced, confirmed, withheld. */
function MonthStrip({ invoices, month }: { invoices: InvoiceListItem[]; month: string }) {
  const received = invoices.filter((inv) => toYmd(inv.received_at).slice(0, 7) === month);
  const invoiced = received.reduce((sum, inv) => sum + inv.amount, 0);
  const confirmed = received.reduce((sum, inv) => sum + inv.verified_amount, 0);
  const withheld = invoiced - confirmed;
  const share = invoiced > 0 ? (confirmed / invoiced) * 100 : 0;
  return (
    <section className="mt-4 rounded-xl bg-paper px-5 py-4" aria-label={`Totals for ${formatMonthName(month)}`}>
      <div className="flex flex-wrap items-baseline gap-x-8 gap-y-2">
        <p className="text-sm font-semibold text-ink">This month</p>
        <Figure value={String(received.length)} label={received.length === 1 ? "invoice" : "invoices"} />
        <Figure value={formatEURRound(invoiced)} label="invoiced" />
        <Figure value={formatEURRound(confirmed)} label="confirmed" tone="text-confirmed" />
        <Figure value={formatEURRound(withheld)} label="withheld" tone="text-withheld" />
      </div>
      <div
        className="mt-3 flex h-1.5 gap-0.5 overflow-hidden rounded-md bg-ink/10"
        role="img"
        aria-label={`${Math.round(share)}% of the invoiced amount is confirmed by sensors`}
      >
        <span className="bg-confirmed" style={{ width: `${share}%` }} />
        <span className="bg-withheld" style={{ width: `${100 - share}%` }} />
      </div>
    </section>
  );
}

export default function OfficerInboxPage() {
  const router = useRouter();
  // The clock is read with each fetch, not during render, so the page shell stays static.
  const { data: result, error, loading } = usePolling("officer-invoices", async () => ({
    invoices: await api.listInvoices(),
    month: currentMonth(),
  }));

  if (loading) return <LoadingState />;
  if (!result) return <ErrorState message={error ?? "Could not load invoices."} />;
  const data = result.invoices;

  const invoices = [...data].sort((a, b) => rank(a) - rank(b) || b.received_at.localeCompare(a.received_at));
  const toDecide = data.filter(awaitingDecision).length;
  const toPay = data.filter(awaitingPayment).length;
  const waiting = [
    toDecide > 0 ? `${plural(toDecide, "invoice")} awaiting your decision` : null,
    toPay > 0 ? `${toPay} approved, awaiting payment` : null,
  ].filter(Boolean);

  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h1 className="text-3xl font-extrabold tracking-tight text-ink">Invoices</h1>
        <p className="text-sm text-ink/70">{waiting.length > 0 ? waiting.join(" · ") : "Nothing is waiting for you"}</p>
      </div>

      <MonthStrip invoices={data} month={result.month} />

      {error && (
        <div className="mt-4">
          <ErrorState message={`Could not refresh: ${error}`} />
        </div>
      )}

      <div className="mt-4 overflow-x-auto rounded-xl bg-paper">
        <table className="w-full min-w-[1040px] text-sm">
          <thead>
            <tr className="border-b border-ink/10 text-left text-xs text-silent">
              <th className="py-3 pl-5 pr-3 font-semibold">Contractor</th>
              <th className="px-3 py-3 font-semibold">Invoice</th>
              <th className="px-3 py-3 font-semibold">Work period</th>
              <th className="px-3 py-3 text-right font-semibold">Invoiced and confirmed</th>
              <th className="px-3 py-3 font-semibold">Lines</th>
              <th className="px-3 py-3 font-semibold">Sensor check</th>
              <th className="py-3 pl-3 pr-5 font-semibold">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink/10">
            {invoices.map((inv) => {
              const open = awaitingDecision(inv);
              const closed = rank(inv) === 3;
              return (
                <tr
                  key={inv.id}
                  onClick={() => router.push(`/officer/invoices/${inv.id}`)}
                  className={`cursor-pointer hover:bg-limestone/60 ${closed ? "text-ink/70" : "text-ink"}`}
                >
                  {/* Invoices awaiting a decision carry a night-coloured left edge. */}
                  <td className={`py-3 pl-4 pr-3 ${open ? "border-l-4 border-night font-semibold" : "border-l-4 border-transparent"}`}>
                    <span className="flex items-center gap-2.5">
                      <ServiceIcon type={inv.service_type} className={`h-4 w-4 ${closed ? "text-silent" : "text-ink"}`} />
                      {/* Long names end in an ellipsis on a narrow screen; the full name is in the tooltip. */}
                      <span className="max-w-44 truncate min-[1600px]:max-w-none" title={inv.contractor.name}>
                        {inv.contractor.name}
                      </span>
                    </span>
                  </td>
                  <td className="px-3 py-3">
                    <Link
                      href={`/officer/invoices/${inv.id}`}
                      onClick={(e) => e.stopPropagation()}
                      className="whitespace-nowrap font-semibold text-ink hover:underline"
                    >
                      {inv.number}
                    </Link>
                  </td>
                  <td className="whitespace-nowrap px-3 py-3">{formatPeriod(inv.period_start, inv.period_end)}</td>
                  <td className="px-3 py-3 text-right">
                    <AmountChange amount={inv.amount} verified={inv.verified_amount} />
                  </td>
                  <td className="px-3 py-3">
                    <LineGlyphs service={inv.service_type} counts={inv.line_counts} />
                  </td>
                  <td className="px-3 py-3">
                    <VerificationBadge status={inv.status} verification={inv.verification_status} counts={inv.line_counts} />
                  </td>
                  <td className="py-3 pl-3 pr-5">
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
    </>
  );
}
