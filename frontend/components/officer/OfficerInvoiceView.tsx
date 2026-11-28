"use client";

import { ArrowLeft, Sparkles } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Card, ErrorState, LoadingState } from "@/components/AppShell";
import { FinancedBadge, StatusBadge, VerificationBadge } from "@/components/badges";
import { EventHistory } from "@/components/EventHistory";
import { LinesTable } from "@/components/LinesTable";
import { TotalsBar } from "@/components/TotalsBar";
import { api } from "@/lib/api";
import { amountsByVerdict } from "@/lib/evidence";
import { formatDate, formatEUR, formatPeriod } from "@/lib/format";
import { usePolling } from "@/lib/usePolling";
import { DecisionPanel } from "./DecisionPanel";

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="text-sm font-medium text-slate-900">{value}</dd>
    </div>
  );
}

export function OfficerInvoiceView() {
  const { id } = useParams<{ id: string }>();
  const { data: invoice, error, loading, setData } = usePolling(`invoice-${id}`, () => api.getInvoice(id));

  const back = (
    <Link href="/officer/invoices" className="inline-flex items-center gap-1 text-sm font-medium text-teal-800 hover:underline">
      <ArrowLeft className="h-4 w-4" aria-hidden /> Inbox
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

  const totals = amountsByVerdict(invoice.lines);
  const counts = invoice.line_counts;

  return (
    <>
      {back}
      <div className="mt-4 grid items-start gap-5 lg:grid-cols-3">
        <div className="grid min-w-0 gap-5 lg:col-span-2">
          {/* 1. Header */}
          <Card className="p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm text-slate-500">{invoice.contractor.name}</p>
                <h1 className="font-mono text-2xl font-semibold tracking-tight text-slate-900">{invoice.number}</h1>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <VerificationBadge status={invoice.verification_status} />
                <StatusBadge status={invoice.status} />
                {invoice.status === "financed" && <FinancedBadge />}
              </div>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
              <Meta label="Work period" value={formatPeriod(invoice.period_start, invoice.period_end)} />
              <Meta label="Contract" value={invoice.contract_number} />
              <Meta label="Received" value={formatDate(invoice.received_at)} />
            </dl>
          </Card>

          {/* 2. Confirmed amount */}
          <Card className="p-5">
            <p className="text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl">
              Confirmed <span className="tabular-nums text-emerald-700">{formatEUR(invoice.verified_amount)}</span>{" "}
              <span className="text-slate-400">of</span> <span className="tabular-nums">{formatEUR(invoice.amount)}</span>
            </p>
            <div className="mt-4">
              <TotalsBar confirmed={totals.confirmed} notConfirmed={totals.not_confirmed} noData={totals.no_data} />
            </div>
            <p className="mt-3 text-sm text-slate-600">
              <span className="font-medium text-slate-900">{counts.confirmed}</span> confirmed ·{" "}
              <span className="font-medium text-slate-900">{counts.not_confirmed}</span> not confirmed ·{" "}
              <span className="font-medium text-slate-900">{counts.no_data}</span> no data
            </p>
          </Card>

          {/* 3. Agent summary */}
          <Card className="p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Sparkles className="h-4 w-4 text-teal-700" aria-hidden /> Agent summary
            </h2>
            <p className="mt-2 text-[15px] leading-relaxed text-slate-800">{invoice.summary}</p>
            <p className="mt-3 text-xs text-slate-500">
              AI-written summary. Verdicts come from fixed rules on sensor data.
            </p>
          </Card>

          {/* 4. Lines with evidence */}
          <Card className="overflow-hidden">
            <h2 className="px-5 pb-2 pt-4 text-sm font-semibold text-slate-900">
              Invoice lines <span className="font-normal text-slate-500">({invoice.lines.length})</span>
            </h2>
            <LinesTable lines={invoice.lines} />
          </Card>

          {/* 5. Event history */}
          <Card>
            <EventHistory invoice={invoice} />
          </Card>
        </div>

        {/* Decision panel: sticky on desktop, below the content on mobile */}
        <aside className="lg:sticky lg:top-6">
          <DecisionPanel key={invoice.id} invoice={invoice} onChange={setData} />
        </aside>
      </div>
    </>
  );
}
