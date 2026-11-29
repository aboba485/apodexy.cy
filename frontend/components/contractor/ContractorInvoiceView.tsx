"use client";

import { ChevronLeft } from "lucide-react";
import { useTranslations } from "next-intl";
import { useParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { StatusBadge } from "@/components/badges";
import { ConfirmStep } from "@/components/ConfirmStep";
import { EvidenceView } from "@/components/evidence/EvidenceView";
import { ConfirmedOf, LinesHeading } from "@/components/InvoiceParts";
import { LinesTable, PlainLinesTable } from "@/components/LinesTable";
import { ApiProblem, LoadingState } from "@/components/states";
import { TotalsBar } from "@/components/TotalsBar";
import { Link } from "@/i18n/navigation";
import { api } from "@/lib/api";
import type { FinancingOffer, MyInvoice } from "@/lib/api/types";
import { amountsByVerdict } from "@/lib/evidence";
import { add } from "@/lib/money";
import { useAttemptKey } from "@/lib/useAttemptKey";
import { useErrorText } from "@/lib/useErrorText";
import { useFormat } from "@/lib/useFormat";
import { usePartyName } from "@/lib/usePartyName";
import { usePolling } from "@/lib/usePolling";

function Notice({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-ink/10 bg-paper px-5 py-4">
      <p className="text-base font-semibold text-ink">{title}</p>
      {children && <div className="mt-1 text-sm text-muted">{children}</div>}
    </div>
  );
}

/**
 * "Get paid today": the bank's advance on the confirmed amount. The hero of this screen.
 * Taking it is a second, explicit step that shows the fee and what follows later.
 */
function AdvanceOffer({ offer, onAccepted }: { offer: FinancingOffer; onAccepted: (invoice: MyInvoice) => void }) {
  const t = useTranslations("advance");
  const tc = useTranslations("common");
  const f = useFormat();
  const text = useErrorText();
  const keyFor = useAttemptKey();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const bank = usePartyName()(offer.bank);
  // Today's payment plus the remainder the bank passes on later: the invoice less the fee.
  const total = add(offer.net_amount, offer.remainder_amount);

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      onAccepted(await api.acceptFinancing(offer.id, keyFor(`accept:${offer.id}`)));
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl bg-night px-6 py-5 text-paper">
      <p className="text-sm font-semibold text-paper/80">{t("title", { bank })}</p>
      {confirming ? (
        <div className="mt-3 max-w-md">
          <ConfirmStep
            tone="night"
            title={t("confirmTitle")}
            rows={[
              { label: t("receive"), value: f.eur(offer.net_amount), strong: true },
              { label: t("fee"), value: f.eur(offer.fee_amount) },
              { label: t("later"), value: f.eur(offer.remainder_amount) },
              { label: t("totalLabel"), value: f.eur(total) },
              { label: t("paidBy"), value: bank },
            ]}
            warning={tc("irreversible")}
            confirm={t("confirm")}
            confirming={t("paying")}
            cancel={t("cancel")}
            busy={busy}
            onConfirm={accept}
            onCancel={() => setConfirming(false)}
          />
        </div>
      ) : (
        <>
          <div className="mt-2 flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
            <div>
              <p className="text-sm text-paper/75">{t("receive")}</p>
              <p className="text-6xl font-extrabold tracking-tight text-lamp">{f.eur(offer.net_amount)}</p>
              <p className="mt-2 text-xs text-paper/75">
                {t("breakdown", {
                  advanceRate: f.percent(offer.advance_rate),
                  financed: f.eur(offer.financed_amount),
                  advance: f.eur(offer.advance_amount),
                  feeRate: f.percent(offer.fee_rate),
                  fee: f.eur(offer.fee_amount),
                })}
              </p>
              <p className="mt-1 text-sm text-paper">
                {t("afterPayment", { amount: f.eur(offer.remainder_amount) })}
                <span className="text-paper/75"> · {t("total", { total: f.eur(total), fee: f.eur(offer.fee_amount) })}</span>
              </p>
            </div>
            <button
              type="button"
              onClick={() => setConfirming(true)}
              className="rounded-md bg-paper px-6 py-3 text-base font-semibold text-night hover:bg-paper/90"
            >
              {t("button")}
            </button>
          </div>
          <p className="mt-4 border-t border-paper/15 pt-3 text-xs text-paper/75">{t("note")}</p>
        </>
      )}
      {error !== null && (
        <p role="alert" className="mt-3 rounded-md bg-paper px-3 py-2 text-sm font-semibold text-ink">
          {text(error)}
        </p>
      )}
    </section>
  );
}

export function ContractorInvoiceView() {
  const t = useTranslations("contractorCard");
  const tcard = useTranslations("card");
  const tc = useTranslations("common");
  const ts = useTranslations("services");
  const nameOf = usePartyName();
  const f = useFormat();
  const { id } = useParams<{ id: string }>();
  // The contractor's own invoice: the session decides whose, and somebody else's is "not found".
  const { data: invoice, error, loading, setData } = usePolling(`my-invoice-${id}`, () => api.getMyInvoice(id));

  const back = (
    <Link
      href="/contractor/invoices"
      className="inline-flex items-center gap-1 text-sm font-semibold text-ink hover:underline"
    >
      <ChevronLeft className="h-4 w-4" aria-hidden /> {tcard("allInvoices")}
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

  // Until the officer decides, the API withholds the sensor result: there is nothing to show yet.
  const published = invoice.result === "published" ? invoice : null;
  const offer = invoice.financing;
  const payment = invoice.payment;
  const customer = nameOf(invoice.customer);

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
          <p className="text-sm text-muted">{tcard("customer", { name: customer })}</p>
          <h1 className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span className="text-3xl font-semibold tracking-tight text-ink">{invoice.number}</span>
            <span className="text-sm font-normal text-muted">
              {tcard("metaContractor", {
                work: ts(`${invoice.service_type}.label`),
                period: f.period(invoice.period_start, invoice.period_end),
                contract: invoice.contract_number,
                amount: f.eur(invoice.amount),
              })}
            </span>
          </h1>
        </div>
        <div className="pt-1">
          <StatusBadge status={invoice.status} financing={invoice.financing} payment_pending={invoice.payment_pending} />
        </div>
      </div>

      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] gap-5">
        {/* The advance offer is the hero while it is open */}
        {invoice.status === "approved" && offer && offer.status === "offered" && (
          <AdvanceOffer offer={offer} onAccepted={setData} />
        )}

        {invoice.payment_pending && invoice.status !== "paid" && <Notice title={t("paymentPendingTitle")}>{t("paymentPendingText")}</Notice>}

        {/* Awaiting decision: no verdicts, no advance */}
        {!published && <Notice title={t("awaitingTitle")}>{t("awaitingText")}</Notice>}

        {invoice.status === "rejected" && (
          <Notice title={t("rejectedTitle", { customer })}>
            <p className="text-ink">{t("reason", { reason: invoice.rejection_reason ?? "" })}</p>
            {invoice.decided_at && <p className="mt-1 text-xs text-muted">{f.dateTime(invoice.decided_at)}</p>}
          </Notice>
        )}

        {invoice.status === "paid" && payment && (
          <Notice title={t("paidTitle", { customer, amount: f.eur(payment.amount) })}>
            {t("reference", { date: f.dateTime(payment.paid_at), reference: payment.reference })}
            {payment.payee === "bank" && (
              <p className="mt-1">{t("paidToBank", { bank: offer ? nameOf(offer.bank) : payment.payee_name })}</p>
            )}
          </Notice>
        )}

        {/* The remainder the bank passes on once the municipality has paid */}
        {offer && offer.status === "repaid" && (
          <Notice title={t("remainderTitle", { amount: f.eur(offer.remainder_amount), bank: nameOf(offer.bank) })}>
            {[
              offer.remainder_paid_at ? f.dateTime(offer.remainder_paid_at) : null,
              offer.remainder_reference ? t("advanceReference", { reference: offer.remainder_reference }) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            <p className="mt-1">
              {t("totalReceived", {
                total: f.eur(add(offer.net_amount, offer.remainder_amount)),
                fee: f.eur(offer.fee_amount),
              })}
            </p>
          </Notice>
        )}

        {offer && (offer.status === "paid" || offer.status === "repaid") && (
          <Notice title={t("advanceTitle", { amount: f.eur(offer.net_amount), bank: nameOf(offer.bank) })}>
            {[offer.paid_at ? f.dateTime(offer.paid_at) : null, offer.reference ? t("advanceReference", { reference: offer.reference }) : null]
              .filter(Boolean)
              .join(" · ")}
            {invoice.status === "financed" && (
              <p className="mt-1">{t("advanceAwaiting", { bank: nameOf(offer.bank), remainder: f.eur(offer.remainder_amount) })}</p>
            )}
          </Notice>
        )}

        {/* Result of the sensor check */}
        {published && published.status !== "rejected" && (
          <div>
            <div className="grid items-end gap-x-6 gap-y-3 lg:grid-cols-[auto_minmax(0,1fr)]">
              <ConfirmedOf confirmed={published.verified_amount} total={published.amount} />
              <div className="pb-1">
                <TotalsBar amounts={amountsByVerdict(published.lines)} />
              </div>
            </div>
            {published.approved_amount !== null && published.approved_amount !== published.verified_amount && (
              <p className="mt-3 rounded-md bg-paper p-3 text-sm text-ink">
                {t.rich("municipalityApproved", {
                  amount: f.eur(published.approved_amount),
                  strong: (chunks) => <span className="font-semibold">{chunks}</span>,
                })}
                {published.note && <> {t("officerNote", { note: published.note })}</>}
              </p>
            )}
          </div>
        )}

        {/* The same sensor evidence as the officer sees, then one sentence per line */}
        {published && <EvidenceView service={published.service_type} lines={published.lines} />}
        <div className="rounded-xl bg-paper">
          <LinesHeading count={invoice.lines.length} />
          {published ? (
            <LinesTable service={published.service_type} lines={published.lines} />
          ) : (
            <PlainLinesTable lines={invoice.lines} />
          )}
        </div>
      </div>
    </>
  );
}
