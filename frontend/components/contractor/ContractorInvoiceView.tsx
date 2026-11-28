"use client";

import { ArrowLeft, Banknote, CircleCheckBig, Clock, Landmark, XCircle } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Card, ErrorState, LoadingState } from "@/components/AppShell";
import { StatusBadge } from "@/components/badges";
import { LinesTable, PlainLinesTable } from "@/components/LinesTable";
import { TotalsBar } from "@/components/TotalsBar";
import { api } from "@/lib/api";
import type { FinancingOffer, Invoice } from "@/lib/api/types";
import { amountsByVerdict } from "@/lib/evidence";
import { formatDateTime, formatEUR, formatPeriod } from "@/lib/format";
import { usePolling } from "@/lib/usePolling";

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="text-sm font-medium text-slate-900">{value}</dd>
    </div>
  );
}

function Notice({ icon, tone, children }: { icon: ReactNode; tone: string; children: ReactNode }) {
  return (
    <div className={`flex gap-3 rounded-xl border p-5 ${tone}`}>
      <span className="mt-0.5 shrink-0">{icon}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function Reference({ value }: { value: string | null }) {
  return value ? <span className="font-mono text-[13px]">{value}</span> : null;
}

/** "Get paid today": the Bank of Cyprus advance on the confirmed amount. */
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
    <section className="overflow-hidden rounded-xl border border-indigo-200 bg-white shadow-sm">
      <div className="flex items-center gap-2 bg-indigo-600 px-5 py-3 text-sm font-semibold text-white">
        <Landmark className="h-4 w-4" aria-hidden /> Bank of Cyprus can pay you today
      </div>
      <div className="grid gap-5 p-5 sm:grid-cols-[1fr_auto] sm:items-end">
        <div>
          <p className="text-sm text-slate-600">You receive today</p>
          <p className="text-5xl font-semibold tabular-nums tracking-tight text-slate-900">
            {formatEUR(offer.net_amount)}
          </p>
          <p className="mt-2 text-sm text-slate-600">
            Advance {percent(offer.advance_rate)} of {formatEUR(offer.financed_amount)} ={" "}
            <span className="font-medium text-slate-900">{formatEUR(offer.advance_amount)}</span> · Fee{" "}
            {percent(offer.fee_rate)} = <span className="font-medium text-slate-900">{formatEUR(offer.fee_amount)}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={accept}
          disabled={busy}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-6 py-3 text-base font-semibold text-white shadow-sm hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-300"
        >
          <Banknote className="h-5 w-5" aria-hidden />
          {busy ? "Paying…" : "Get paid today"}
        </button>
      </div>
      <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
        Only the amount confirmed by sensors is financed. When the municipality pays, the money goes to the bank
        to repay the advance.
      </p>
      {error && (
        <p role="alert" className="mx-5 mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      )}
    </section>
  );
}

function AdvancePaid({ offer }: { offer: FinancingOffer }) {
  return (
    <Notice icon={<Landmark className="h-5 w-5 text-indigo-700" aria-hidden />} tone="border-indigo-200 bg-indigo-50">
      <p className="text-lg font-semibold text-slate-900">
        Advance of {formatEUR(offer.net_amount)} paid by Bank of Cyprus
      </p>
      <p className="mt-1 text-sm text-slate-700">
        {offer.paid_at && formatDateTime(offer.paid_at)}
        {offer.reference && (
          <>
            {" · Reference "}
            <Reference value={offer.reference} />
          </>
        )}
      </p>
    </Notice>
  );
}

export function ContractorInvoiceView() {
  const { id } = useParams<{ id: string }>();
  const { data: invoice, error, loading, setData } = usePolling(`invoice-${id}`, () => api.getInvoice(id));

  const back = (
    <Link
      href="/contractor/invoices"
      className="inline-flex items-center gap-1 text-sm font-medium text-teal-800 hover:underline"
    >
      <ArrowLeft className="h-4 w-4" aria-hidden /> All invoices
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

  return (
    <>
      {back}
      <div className="mt-4 grid gap-5">
        {/* Header */}
        <Card className="p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm text-slate-500">Customer: {invoice.customer.name}</p>
              <h1 className="font-mono text-2xl font-semibold tracking-tight text-slate-900">{invoice.number}</h1>
            </div>
            <StatusBadge status={invoice.status} />
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
            <Meta label="Work period" value={formatPeriod(invoice.period_start, invoice.period_end)} />
            <Meta label="Contract" value={invoice.contract_number} />
            <Meta label="Invoiced" value={formatEUR(invoice.amount)} />
          </dl>
        </Card>

        {/* Awaiting decision: no verdicts, no advance */}
        {awaiting && (
          <Notice icon={<Clock className="h-5 w-5 text-amber-700" aria-hidden />} tone="border-amber-200 bg-amber-50">
            <p className="text-lg font-semibold text-slate-900">
              Sensor check complete. Awaiting the municipality&apos;s decision.
            </p>
            <p className="mt-1 text-sm text-slate-700">You will see the result here as soon as the officer decides.</p>
          </Notice>
        )}

        {/* Rejected */}
        {invoice.status === "rejected" && (
          <Notice icon={<XCircle className="h-5 w-5 text-slate-600" aria-hidden />} tone="border-slate-200 bg-white">
            <p className="text-lg font-semibold text-slate-900">Rejected by Nicosia Municipality</p>
            <p className="mt-1 text-sm text-slate-800">Reason: {invoice.rejection_reason}</p>
            {invoice.decided_at && <p className="mt-1 text-xs text-slate-500">{formatDateTime(invoice.decided_at)}</p>}
          </Notice>
        )}

        {/* Paid by the municipality */}
        {invoice.status === "paid" && payment && (
          <Notice
            icon={<CircleCheckBig className="h-5 w-5 text-emerald-700" aria-hidden />}
            tone="border-emerald-200 bg-emerald-50"
          >
            <p className="text-lg font-semibold text-slate-900">
              Paid by Nicosia Municipality: {formatEUR(payment.amount)}
            </p>
            <p className="mt-1 text-sm text-slate-700">
              {formatDateTime(payment.paid_at)} · Reference <Reference value={payment.reference} />
            </p>
            {payment.payee === "bank" && (
              <p className="mt-1 text-sm text-slate-700">
                The payment went to Bank of Cyprus to repay your advance.
              </p>
            )}
          </Notice>
        )}

        {/* Advance already taken */}
        {offer && (offer.status === "paid" || offer.status === "repaid") && <AdvancePaid offer={offer} />}

        {/* Result of the sensor check */}
        {decided && (
          <Card className="p-5">
            <p className="text-3xl font-semibold tracking-tight text-slate-900">
              Confirmed <span className="tabular-nums text-emerald-700">{formatEUR(invoice.verified_amount)}</span>{" "}
              <span className="text-slate-400">of</span> <span className="tabular-nums">{formatEUR(invoice.amount)}</span>
            </p>
            <div className="mt-4">
              <TotalsBar confirmed={totals.confirmed} notConfirmed={totals.not_confirmed} noData={totals.no_data} />
            </div>
            {approved !== invoice.verified_amount && (
              <p className="mt-4 rounded-lg bg-slate-50 p-3 text-sm text-slate-800">
                The municipality approved <span className="font-semibold">{formatEUR(approved)}</span>.
                {invoice.note && <> Note from the officer: {invoice.note}</>}
              </p>
            )}
            {invoice.status === "financed" && (
              <p className="mt-4 text-sm text-slate-600">
                Awaiting payment from the municipality. It will go to Bank of Cyprus to repay the advance.
              </p>
            )}
          </Card>
        )}

        {/* Advance offer */}
        {invoice.status === "approved" && offer && offer.status === "offered" && (
          <AdvanceOffer offer={offer} onAccepted={setData} />
        )}

        {/* Lines */}
        <Card className="overflow-hidden">
          <h2 className="px-5 pb-2 pt-4 text-sm font-semibold text-slate-900">
            Invoice lines <span className="font-normal text-slate-500">({invoice.lines.length})</span>
          </h2>
          {awaiting ? <PlainLinesTable lines={invoice.lines} /> : <LinesTable lines={invoice.lines} />}
        </Card>
      </div>
    </>
  );
}
