"use client";

import { ArrowLeft, Sparkles } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Panel, ErrorState, LoadingState } from "@/components/AppShell";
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
      <dt className="text-xs text-silent">{label}</dt>
      <dd className="text-sm font-semibold text-ink">{value}</dd>
    </div>
  );
}

export function OfficerInvoiceView() {
  const { id } = useParams<{ id: string }>();
  const { data: invoice, error, loading, setData } = usePolling(`invoice-${id}`, () => api.getInvoice(id));

  const back = (
    <Link href="/officer/invoices" className="inline-flex items-center gap-1 text-sm font-semibold text-ink hover:underline">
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
          <Panel className="p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm text-silent">{invoice.contractor.name}</p>
                <h1 className=" text-xl font-semibold tracking-tight text-ink">{invoice.number}</h1>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <VerificationBadge
                  status={invoice.status}
                  verification={invoice.verification_status}
                  counts={invoice.line_counts}
                />
                <StatusBadge status={invoice.status} />
                {invoice.status === "financed" && <FinancedBadge />}
              </div>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
              <Meta label="Work period" value={formatPeriod(invoice.period_start, invoice.period_end)} />
              <Meta label="Contract" value={invoice.contract_number} />
              <Meta label="Received" value={formatDate(invoice.received_at)} />
            </dl>
          </Panel>

          {/* 2. Confirmed amount */}
          <Panel className="p-5">
            <p className="text-3xl font-semibold tracking-tight text-ink sm:text-3xl">
              Confirmed <span className="tabular-nums text-confirmed">{formatEUR(invoice.verified_amount)}</span>{" "}
              <span className="text-silent">of</span> <span className="tabular-nums">{formatEUR(invoice.amount)}</span>
            </p>
            <div className="mt-4">
              <TotalsBar confirmed={totals.confirmed} notConfirmed={totals.not_confirmed} noData={totals.no_data} />
            </div>
            <p className="mt-3 text-sm text-ink/70">
              <span className="font-semibold text-ink">{counts.confirmed}</span> confirmed ·{" "}
              <span className="font-semibold text-ink">{counts.not_confirmed}</span> not confirmed ·{" "}
              <span className="font-semibold text-ink">{counts.no_data}</span> no data
            </p>
          </Panel>

          {/* 3. Agent summary */}
          <Panel className="p-5">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
              <Sparkles className="h-4 w-4 text-ink" aria-hidden /> Agent summary
            </h2>
            <p className="mt-2 text-[15px] leading-relaxed text-ink">{invoice.summary}</p>
            <p className="mt-3 text-xs text-silent">
              AI-written summary. Verdicts come from fixed rules on sensor data.
            </p>
          </Panel>

          {/* 4. Lines with evidence */}
          <Panel className="overflow-hidden">
            <h2 className="px-5 pb-2 pt-4 text-sm font-semibold text-ink">
              Invoice lines <span className="font-normal text-silent">({invoice.lines.length})</span>
            </h2>
            <LinesTable lines={invoice.lines} />
          </Panel>

          {/* 5. Event history */}
          <Panel>
            <EventHistory invoice={invoice} />
          </Panel>
        </div>

        {/* Decision panel: sticky on desktop, below the content on mobile */}
        <aside className="lg:sticky lg:top-6">
          <DecisionPanel key={invoice.id} invoice={invoice} onChange={setData} />
        </aside>
      </div>
    </>
  );
}
