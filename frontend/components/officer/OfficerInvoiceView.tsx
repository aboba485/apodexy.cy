"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ErrorState, LoadingState, Panel } from "@/components/AppShell";
import { FinancedBadge, StatusBadge, VerificationBadge } from "@/components/badges";
import { EventHistory } from "@/components/EventHistory";
import { EvidenceView } from "@/components/evidence/EvidenceView";
import { LinesTable } from "@/components/LinesTable";
import { TotalsBar } from "@/components/TotalsBar";
import { api } from "@/lib/api";
import { amountsByVerdict } from "@/lib/evidence";
import { formatDate, formatEURShort, formatPeriod } from "@/lib/format";
import { usePolling } from "@/lib/usePolling";
import { PaymentOrder } from "./PaymentOrder";

export function OfficerInvoiceView() {
  const { id } = useParams<{ id: string }>();
  const { data: invoice, error, loading, setData } = usePolling(`invoice-${id}`, () => api.getInvoice(id));

  const back = (
    <Link href="/officer/invoices" className="inline-flex items-center gap-1 text-sm font-semibold text-ink hover:underline">
      <ChevronLeft className="h-4 w-4" aria-hidden /> Inbox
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
  const work = invoice.lines[0]?.description;

  return (
    <>
      {back}

      {/* Header */}
      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-ink/70">{invoice.contractor.name}</p>
          <h1 className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span className="text-3xl font-semibold tracking-tight text-ink">{invoice.number}</span>
            <span className="text-sm font-normal text-ink/70">
              {work ? `${work} · ` : ""}
              {formatPeriod(invoice.period_start, invoice.period_end)} · contract {invoice.contract_number} · received{" "}
              {formatDate(invoice.received_at)}
            </span>
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <VerificationBadge
            status={invoice.status}
            verification={invoice.verification_status}
            counts={invoice.line_counts}
          />
          <StatusBadge status={invoice.status} />
          {invoice.status === "financed" && <FinancedBadge />}
        </div>
      </div>

      {/* Confirmed amount */}
      <div className="mt-3 grid items-end gap-x-8 gap-y-3 lg:grid-cols-[auto_minmax(0,1fr)]">
        <p className="text-5xl font-extrabold tracking-tight text-ink">
          Confirmed <span className="text-confirmed">{formatEURShort(invoice.verified_amount)}</span>{" "}
          <span className="font-normal text-silent">of</span> {formatEURShort(invoice.amount)}
        </p>
        <div className="pb-1">
          <TotalsBar confirmed={totals.confirmed} notConfirmed={totals.not_confirmed} noData={totals.no_data} />
        </div>
      </div>
      <p className="mt-1 text-sm text-ink/70">
        {counts.confirmed} confirmed, {counts.not_confirmed} not confirmed, {counts.no_data} no data
      </p>

      <div className="mt-4 grid items-start gap-6 lg:grid-cols-[minmax(0,68fr)_minmax(0,32fr)]">
        <div className="grid min-w-0 gap-5">
          {/* Sensor evidence for the whole invoice, in the view of its service */}
          <EvidenceView lines={invoice.lines} animate />

          {/* Agent summary */}
          <div>
            <h2 className="text-base font-semibold text-ink">Agent summary</h2>
            <p className="mt-1 text-base text-ink">{invoice.summary}</p>
            <p className="mt-1 text-xs text-silent">AI-written summary. Verdicts come from fixed rules on sensor data.</p>
          </div>

          {/* Lines with plain-English evidence */}
          <div className="rounded-xl bg-paper">
            <h2 className="px-5 pb-1 pt-4 text-base font-semibold text-ink">
              Invoice lines <span className="font-normal text-silent">({invoice.lines.length})</span>
            </h2>
            <LinesTable lines={invoice.lines} />
          </div>

          {/* History */}
          <Panel>
            <EventHistory invoice={invoice} />
          </Panel>
        </div>

        {/* Payment order: sticky on desktop, below the content on mobile */}
        <aside className="lg:sticky lg:top-6">
          <PaymentOrder key={invoice.id} invoice={invoice} onChange={setData} />
        </aside>
      </div>
    </>
  );
}
