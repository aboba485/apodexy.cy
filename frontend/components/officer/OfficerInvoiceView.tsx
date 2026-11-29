"use client";

import { ChevronLeft } from "lucide-react";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { Panel } from "@/components/AppShell";
import { ApiProblem, LoadingState } from "@/components/states";
import { StatusBadge, VerificationBadge } from "@/components/badges";
import { ConfirmedOf, LinesHeading } from "@/components/InvoiceParts";
import { EventHistory } from "@/components/EventHistory";
import { EvidenceView } from "@/components/evidence/EvidenceView";
import { LinesTable, PlainLinesTable } from "@/components/LinesTable";
import { TotalsBar } from "@/components/TotalsBar";
import { Link } from "@/i18n/navigation";
import { api } from "@/lib/api";
import { amountsByVerdict } from "@/lib/evidence";
import { useFormat } from "@/lib/useFormat";
import { usePolling } from "@/lib/usePolling";
import { PaymentOrder } from "./PaymentOrder";

export function OfficerInvoiceView() {
  const t = useTranslations("card");
  const tc = useTranslations("common");
  const tt = useTranslations("totals");
  const ts = useTranslations("services");
  const f = useFormat();
  const { id } = useParams<{ id: string }>();
  const { data: invoice, error, loading, setData } = usePolling(`invoice-${id}`, () => api.getInvoice(id));

  const back = (
    <Link href="/officer/invoices" className="inline-flex items-center gap-1 text-sm font-semibold text-ink hover:underline">
      <ChevronLeft className="h-4 w-4" aria-hidden /> {t("inbox")}
    </Link>
  );

  if (loading) return <LoadingState />;
  if (!invoice) {
    return (
      <div className="grid gap-4">
        {back}
        {error && <ApiProblem error={error} notFound={tc("invoiceNotFound")} />}
      </div>
    );
  }

  const counts = invoice.line_counts;
  // The sensors have not finished: there is no result to show and nothing to decide yet.
  const pending = invoice.verification_status === "pending";

  return (
    <>
      {back}
      {error && (
        <div className="mt-3">
          <ApiProblem error={error} />
        </div>
      )}

      {/* Header */}
      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-muted">{invoice.contractor.name}</p>
          <h1 className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span className="text-3xl font-semibold tracking-tight text-ink">{invoice.number}</span>
            <span className="text-sm font-normal text-muted">
              {t("metaOfficer", {
                work: ts(`${invoice.service_type}.label`),
                period: f.period(invoice.period_start, invoice.period_end),
                contract: invoice.contract_number,
                date: f.date(invoice.received_at),
              })}
            </span>
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <VerificationBadge
            status={invoice.status}
            verification={invoice.verification_status}
            counts={invoice.line_counts}
          />
          <StatusBadge status={invoice.status} financing={invoice.financing} payment_pending={invoice.payment_pending} />
        </div>
      </div>

      {/* Confirmed amount */}
      {pending ? (
        <p role="status" className="mt-4 rounded-xl border border-ink/10 bg-paper px-5 py-4 text-base text-ink">
          {t("checking")}
        </p>
      ) : (
        <>
          <div className="mt-3 grid items-end gap-x-6 gap-y-3 lg:grid-cols-[auto_minmax(0,1fr)]">
            <ConfirmedOf confirmed={invoice.verified_amount} total={invoice.amount} />
            <div className="pb-1">
              <TotalsBar amounts={amountsByVerdict(invoice.lines)} />
            </div>
          </div>
          <p className="mt-1 text-sm text-muted">
            {tt("counts", { confirmed: counts.confirmed, notConfirmed: counts.not_confirmed, noData: counts.no_data })}
          </p>
        </>
      )}

      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,66fr)_minmax(0,34fr)]">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-5">
          {/* Sensor evidence for the whole invoice, in the view of its service */}
          {!pending && <EvidenceView service={invoice.service_type} lines={invoice.lines} animate />}

          {/* Summary of the check, and who wrote it */}
          {!pending && invoice.summary !== "" && (
            <div>
              <h2 className="text-base font-semibold text-ink">{t("agentSummary")}</h2>
              <p className="mt-1 text-base text-ink">{invoice.summary}</p>
              <p className="mt-1 text-xs text-muted">{invoice.summary_source === "ai" ? t("agentNote") : t("rulesNote")}</p>
            </div>
          )}

          {/* Lines with plain evidence; without verdicts while the check is running */}
          <div className="rounded-xl bg-paper">
            <LinesHeading count={invoice.lines.length} />
            {pending ? <PlainLinesTable lines={invoice.lines} /> : <LinesTable service={invoice.service_type} lines={invoice.lines} />}
          </div>

          {/* History */}
          <Panel>
            <EventHistory invoice={invoice} />
          </Panel>
        </div>

        {/* Payment order: sticky on desktop, below the content on mobile */}
        <aside className="lg:sticky lg:top-6">
          {!pending && <PaymentOrder key={invoice.id} invoice={invoice} onChange={setData} />}
        </aside>
      </div>
    </>
  );
}
