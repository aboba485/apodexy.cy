"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { ErrorState, LoadingState } from "@/components/AppShell";
import { StatusBadge } from "@/components/badges";
import { LinesTable, PlainLinesTable, StripLegend } from "@/components/LinesTable";
import { NightPanel } from "@/components/NightPanel";
import { TotalsBar } from "@/components/TotalsBar";
import { api } from "@/lib/api";
import type { FinancingOffer, Invoice } from "@/lib/api/types";
import { amountsByVerdict, nightAxis } from "@/lib/evidence";
import { formatDateTime, formatEUR, formatEURShort, formatPeriod } from "@/lib/format";
import { usePolling } from "@/lib/usePolling";

function Notice({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-ink/10 bg-paper px-5 py-4">
      <p className="text-base font-semibold text-ink">{title}</p>
      {children && <div className="mt-1 text-sm text-ink/70">{children}</div>}
    </div>
  );
}

/** "Get paid today": the Bank of Cyprus advance on the confirmed amount. The hero of this screen. */
function AdvanceOffer({ offer, onAccepted }: { offer: FinancingOffer; onAccepted: (invoice: Invoice) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const percent = (rate: number) => `${Math.round(rate * 100)}%`;

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      onAccepted(await api.acceptFinancing(offer.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl bg-night px-6 py-5 text-paper">
      <p className="text-sm font-semibold text-paper/80">Bank of Cyprus can pay you today</p>
      <div className="mt-2 flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div>
          <p className="text-sm text-paper/75">You receive today</p>
          <p className="text-6xl font-extrabold tracking-tight text-lamp">{formatEUR(offer.net_amount)}</p>
          <p className="mt-2 text-xs text-paper/75">
            Advance {percent(offer.advance_rate)} of {formatEUR(offer.financed_amount)} = {formatEUR(offer.advance_amount)} ·
            Fee {percent(offer.fee_rate)} = {formatEUR(offer.fee_amount)}
          </p>
        </div>
        <button
          type="button"
          onClick={accept}
          disabled={busy}
          className="rounded-md bg-paper px-6 py-3 text-base font-semibold text-night hover:bg-paper/90 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {busy ? "Paying…" : "Get paid today"}
        </button>
      </div>
      <p className="mt-4 border-t border-paper/15 pt-3 text-xs text-paper/75">
        Only the amount confirmed by sensors is financed. When the municipality pays, the money goes to the bank
        to repay the advance.
      </p>
      {error && (
        <p role="alert" className="mt-3 rounded-md bg-paper px-3 py-2 text-sm font-semibold text-ink">
          {error}
        </p>
      )}
    </section>
  );
}

export function ContractorInvoiceView() {
  const { id } = useParams<{ id: string }>();
  const { data: invoice, error, loading, setData } = usePolling(`invoice-${id}`, () => api.getInvoice(id));

  const back = (
    <Link
      href="/contractor/invoices"
      className="inline-flex items-center gap-1 text-sm font-semibold text-ink hover:underline"
    >
      <ChevronLeft className="h-4 w-4" aria-hidden /> All invoices
    </Link>
  );

  if (loading) return <LoadingState />;
  if (!invoice) {
    return (
      <div className="grid gap-4">
        {back}
        <ErrorState message={error ?? "Invoice not found."} />
      </div>
    );
  }

  const awaiting = invoice.status === "received" || invoice.status === "verified";
  const decided = !awaiting && invoice.status !== "rejected";
  const totals = amountsByVerdict(invoice.lines);
  const approved = invoice.approved_amount ?? invoice.verified_amount;
  const offer = invoice.financing;
  const payment = invoice.payment;
  const work = invoice.lines[0]?.description;
  const axis = nightAxis(invoice.lines);

  return (
    <>
      {back}

      {/* Header */}
      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-ink/70">Customer: {invoice.customer.name}</p>
          <h1 className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span className="text-3xl font-semibold tracking-tight text-ink">{invoice.number}</span>
            <span className="text-sm font-normal text-ink/70">
              {work ? `${work} · ` : ""}
              {formatPeriod(invoice.period_start, invoice.period_end)} · contract {invoice.contract_number} · invoiced{" "}
              {formatEUR(invoice.amount)}
            </span>
          </h1>
        </div>
        <div className="pt-1">
          <StatusBadge status={invoice.status} />
        </div>
      </div>

      <div className="mt-4 grid gap-5">
        {/* The advance offer is the hero while it is open */}
        {invoice.status === "approved" && offer && offer.status === "offered" && (
          <AdvanceOffer offer={offer} onAccepted={setData} />
        )}

        {/* Awaiting decision: no verdicts, no advance */}
        {awaiting && (
          <Notice title="Sensor check complete. Awaiting the municipality's decision.">
            You will see the result here as soon as the officer decides.
          </Notice>
        )}

        {invoice.status === "rejected" && (
          <Notice title="Rejected by Nicosia Municipality">
            <p className="text-ink">Reason: {invoice.rejection_reason}</p>
            {invoice.decided_at && <p className="mt-1 text-xs text-silent">{formatDateTime(invoice.decided_at)}</p>}
          </Notice>
        )}

        {invoice.status === "paid" && payment && (
          <Notice title={`Paid by Nicosia Municipality: ${formatEUR(payment.amount)}`}>
            {formatDateTime(payment.paid_at)} · Reference {payment.reference}
            {payment.payee === "bank" && <p className="mt-1">The payment went to Bank of Cyprus to repay your advance.</p>}
          </Notice>
        )}

        {offer && (offer.status === "paid" || offer.status === "repaid") && (
          <Notice title={`Advance of ${formatEUR(offer.net_amount)} paid by Bank of Cyprus`}>
            {offer.paid_at && formatDateTime(offer.paid_at)}
            {offer.reference && ` · Reference ${offer.reference}`}
            {invoice.status === "financed" && (
              <p className="mt-1">
                Awaiting payment from the municipality. It will go to Bank of Cyprus to repay the advance.
              </p>
            )}
          </Notice>
        )}

        {/* Result of the sensor check */}
        {decided && (
          <div>
            <div className="grid items-end gap-x-8 gap-y-3 lg:grid-cols-[auto_minmax(0,1fr)]">
              <p className="text-5xl font-extrabold tracking-tight text-ink">
                Confirmed <span className="text-confirmed">{formatEURShort(invoice.verified_amount)}</span>{" "}
                <span className="font-normal text-silent">of</span> {formatEURShort(invoice.amount)}
              </p>
              <div className="pb-1">
                <TotalsBar confirmed={totals.confirmed} notConfirmed={totals.not_confirmed} noData={totals.no_data} />
              </div>
            </div>
            {approved !== invoice.verified_amount && (
              <p className="mt-3 rounded-md bg-paper p-3 text-sm text-ink">
                The municipality approved <span className="font-semibold">{formatEUR(approved)}</span>.
                {invoice.note && <> Note from the officer: {invoice.note}</>}
              </p>
            )}
          </div>
        )}

        {/* Bins have no night dots: they keep the fill-level panel above the table. */}
        {!awaiting && !axis && <NightPanel lines={invoice.lines} />}
        {/* Lines: a compact strip of night dots per line on one shared axis, then one sentence per line */}
        <div className="rounded-xl bg-paper">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 pb-2 pt-4">
            <h2 className="text-base font-semibold text-ink">
              Invoice lines <span className="font-normal text-silent">({invoice.lines.length})</span>
            </h2>
            {!awaiting && axis && <StripLegend axis={axis} />}
          </div>
          {awaiting ? <PlainLinesTable lines={invoice.lines} /> : <LinesTable lines={invoice.lines} strip />}
        </div>
      </div>
    </>
  );
}
