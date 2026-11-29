"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { ConfirmStep, type ConfirmRow } from "@/components/ConfirmStep";
import { api } from "@/lib/api";
import type { Invoice } from "@/lib/api/types";
import { parseAmount } from "@/lib/format";
import { sub, type Cents } from "@/lib/money";
import { useAttemptKey } from "@/lib/useAttemptKey";
import { useErrorText } from "@/lib/useErrorText";
import { useFormat } from "@/lib/useFormat";
import { usePartyName } from "@/lib/usePartyName";

const inputClass =
  "w-full rounded-md border border-ink/20 bg-paper px-3 py-2 text-sm text-ink placeholder:text-muted";
const primaryButton =
  "inline-flex w-full items-center justify-center rounded-md bg-night px-4 py-3 text-center text-sm font-semibold text-paper hover:bg-night/90 disabled:cursor-not-allowed disabled:bg-silent";
const secondaryButton =
  "inline-flex w-full items-center justify-center rounded-md border border-ink/20 bg-paper px-4 py-2.5 text-sm font-semibold text-ink hover:bg-limestone disabled:opacity-50";
const dangerButton =
  "inline-flex w-full items-center justify-center rounded-md bg-withheld px-4 py-3 text-sm font-semibold text-paper hover:bg-withheld/90 disabled:cursor-not-allowed disabled:bg-silent";

function Row({ label, children, strong }: { label: string; children: ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 text-sm">
      <dt className="text-muted">{label}</dt>
      <dd className={`text-right text-ink ${strong ? "text-base font-extrabold" : "font-semibold"}`}>{children}</dd>
    </div>
  );
}

/** A heading of the order. With a ref it can take focus from code, to announce a new state. */
function Heading({ children, ref }: { children: ReactNode; ref?: Ref<HTMLHeadingElement> }) {
  return (
    <h2 ref={ref} tabIndex={ref ? -1 : undefined} className="text-base font-semibold text-ink">
      {children}
    </h2>
  );
}

/**
 * Round outline seal, stamped onto the order when the officer approves.
 * `stamp` plays the landing animation; otherwise the seal is simply there.
 */
function Seal({ amount, stamp }: { amount: Cents; stamp: boolean }) {
  const t = useTranslations("seal");
  const f = useFormat();
  // The wording runs over the top of the ring, from the lower left to the lower right.
  const radius = 48;
  const dx = radius * Math.cos(Math.PI / 6);
  const dy = radius * Math.sin(Math.PI / 6);
  const arc = `M${64 - dx},${64 + dy} A${radius},${radius} 0 1,1 ${64 + dx},${64 + dy}`;
  return (
    <div
      className={`seal pointer-events-none absolute right-3 top-12 text-confirmed ${stamp ? "seal-stamp" : ""}`}
      role="img"
      aria-label={t("label", { amount: f.eurShort(amount) })}
    >
      <svg width="128" height="128" viewBox="0 0 128 128" fill="none" stroke="currentColor">
        <defs>
          <path id="seal-ring" d={arc} />
        </defs>
        <circle cx="64" cy="64" r="62" strokeWidth="2.5" className="fill-paper/90" />
        <circle cx="64" cy="64" r="38" strokeWidth="1" />
        <text fontSize="13" fontWeight="600" letterSpacing="0.6" fill="currentColor" stroke="none">
          <textPath href="#seal-ring" startOffset="50%" textAnchor="middle">
            {t("ring")}
          </textPath>
        </text>
        <path d="M55 50 l6.5 6.5 l12 -13" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        <text x="64" y="80" textAnchor="middle" fontSize="17" fontWeight="800" fill="currentColor" stroke="none">
          {f.eurShort(amount)}
        </text>
        <circle cx="64" cy="108" r="2" fill="currentColor" stroke="none" />
      </svg>
    </div>
  );
}

interface Props {
  invoice: Invoice;
  /** Called with the server response after a successful action. */
  onChange: (invoice: Invoice) => void;
}

/** The officer's decision, laid out like a bank payment order. */
export function PaymentOrder({ invoice, onChange }: Props) {
  const t = useTranslations("order");
  const tc = useTranslations("common");
  const f = useFormat();
  const nameOf = usePartyName();
  const keyFor = useAttemptKey();
  const [busy, setBusy] = useState(false);
  const text = useErrorText();
  const [error, setError] = useState<unknown>(null);
  // True only when this officer just approved here: the seal lands once, then stays.
  const [stamped, setStamped] = useState(false);
  // Paying is a second, explicit step: the order first shows what will be paid and to whom.
  const [confirmingPay, setConfirmingPay] = useState(false);
  // After Approve, Reject or Pay the order changes under the button that was pressed:
  // focus moves to the heading that says what the order is now.
  const statusHeading = useRef<HTMLHeadingElement>(null);
  const acted = useRef(false);
  useEffect(() => {
    if (!acted.current) return;
    acted.current = false;
    statusHeading.current?.focus();
  }, [invoice.status]);

  async function run(action: () => Promise<Invoice>, onDone?: () => void) {
    setBusy(true);
    setError(null);
    try {
      const updated = await action();
      acted.current = true;
      onDone?.();
      onChange(updated);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const approved = invoice.approved_amount ?? invoice.verified_amount;
  const sealed = invoice.status === "approved" || invoice.status === "financed" || invoice.status === "paid";

  let body: ReactNode;
  if (invoice.status === "received" || invoice.status === "verified") {
    body = <AwaitingDecision invoice={invoice} busy={busy} run={run} keyFor={keyFor} onApproved={() => setStamped(true)} />;
  } else if (invoice.status === "approved" || invoice.status === "financed") {
    // With an advance the payment goes to the bank, which keeps its advance and passes on the remainder.
    const offer = invoice.status === "financed" ? invoice.financing : null;
    const payee = offer ? nameOf(offer.bank) : invoice.contractor.name;
    // The bank that may still advance the money, while nobody has taken its offer.
    const offering = !offer && invoice.financing ? nameOf(invoice.financing.bank) : null;
    const withheld = sub(invoice.amount, approved);
    const rows: ConfirmRow[] = [
      { label: t("amount"), value: f.eur(approved), strong: true },
      { label: t("payTo"), value: payee },
    ];
    if (offer) {
      rows.push(
        { label: t("bankKeeps", { bank: payee }), value: f.eur(offer.advance_amount) },
        { label: t("contractorGets"), value: f.eur(offer.remainder_amount) },
      );
    }
    body = (
      <>
        <div className="min-h-[104px] pr-[132px]">
          <Heading ref={statusHeading}>{offer ? t("financedTitle", { bank: payee }) : t("approvedTitle")}</Heading>
          <p className="mt-1 text-3xl font-extrabold tracking-tight text-ink">{f.eur(approved)}</p>
        </div>
        {confirmingPay && !invoice.payment_pending ? (
          <div className="mt-2 rounded-md bg-limestone p-3">
            <ConfirmStep
              title={t("confirmPayTitle", { amount: f.eurShort(approved), payee })}
              rows={rows}
              warning={tc("irreversible")}
              confirm={t("confirmPay")}
              confirming={t("paying")}
              cancel={t("cancel")}
              busy={busy}
              // Once the payment has been sent the step is over, whatever the outcome: an
              // unconfirmed payment must show its warning, never a second "Confirm payment".
              onConfirm={() => run(() => api.payInvoice(invoice.id, keyFor(`pay:${invoice.id}`)), () => setConfirmingPay(false))}
              onCancel={() => setConfirmingPay(false)}
            />
          </div>
        ) : (
          <>
            {offer && (
              <p className="mt-2 rounded-md bg-limestone p-3 text-sm text-ink">
                {t("financedNote", {
                  bank: payee,
                  advance: f.eur(offer.advance_amount),
                  remainder: f.eur(offer.remainder_amount),
                })}
              </p>
            )}
            <dl className="mt-2 divide-y divide-ink/10">
              <Row label={t("payTo")}>{payee}</Row>
              {withheld > 0 && (
                <Row label={t("withheld")}>
                  <span className="text-withheld">{f.eur(withheld)}</span>
                </Row>
              )}
              {invoice.decided_at && <Row label={t("approvedOn")}>{f.dateTime(invoice.decided_at)}</Row>}
            </dl>
            {invoice.note && (
              <p className="mt-2 rounded-md bg-limestone p-3 text-sm text-ink">{t("noteText", { note: invoice.note })}</p>
            )}
            {invoice.payment_pending ? (
              // A payment was already sent and nobody knows yet whether it arrived: paying again could pay twice.
              <div role="status" className="mt-4 rounded-md border border-lamp bg-lamp/15 p-3 text-sm text-ink">
                <p className="font-semibold">{t("pendingTitle")}</p>
                <p className="mt-1">{t("pendingText", { amount: f.eur(approved) })}</p>
              </div>
            ) : (
              <>
                <button type="button" onClick={() => setConfirmingPay(true)} className={`mt-4 ${primaryButton}`}>
                  {t("pay", { amount: f.eurShort(approved), payee })}
                </button>
                {offering && <p className="mt-3 text-xs text-muted">{t("advanceHint", { bank: offering })}</p>}
              </>
            )}
          </>
        )}
      </>
    );
  } else if (invoice.status === "paid" && invoice.payment) {
    const p = invoice.payment;
    const offer = p.payee === "bank" ? invoice.financing : null;
    const paidTo = offer ? nameOf(offer.bank) : p.payee_name;
    const notPaid = sub(invoice.amount, p.amount);
    body = (
      <>
        <div className="min-h-[104px] pr-[132px]">
          <Heading ref={statusHeading}>{t("paidTitle")}</Heading>
          <p className="mt-1 text-3xl font-extrabold tracking-tight text-confirmed">{f.eur(p.amount)}</p>
        </div>
        <dl className="mt-2 divide-y divide-ink/10">
          <Row label={t("paidTo")}>{paidTo}</Row>
          <Row label={t("date")}>{f.dateTime(p.paid_at)}</Row>
          <Row label={t("reference")}>
            <span className="whitespace-nowrap">{p.reference}</span>
          </Row>
          {notPaid > 0 && (
            <Row label={t("notPaid")}>
              <span className="text-withheld">{f.eur(notPaid)}</span>
            </Row>
          )}
        </dl>
        {offer && (
          <p className="mt-3 text-xs text-muted">
            {t("repaidNote", {
              bank: paidTo,
              advance: f.eur(offer.advance_amount),
              remainder: f.eur(offer.remainder_amount),
            })}
          </p>
        )}
      </>
    );
  } else if (invoice.status !== "rejected") {
    // Paid with no payment on record, or blocked: nothing can be decided or paid from here.
    body = (
      <>
        <Heading ref={statusHeading}>{t("blockedTitle")}</Heading>
        <p className="mt-3 rounded-md bg-limestone p-3 text-sm text-ink">{t("blockedText")}</p>
      </>
    );
  } else {
    body = (
      <>
        <Heading ref={statusHeading}>{t("rejectedTitle")}</Heading>
        <p className="mt-3 rounded-md bg-limestone p-3 text-sm text-ink">{invoice.rejection_reason}</p>
        <dl className="mt-2 divide-y divide-ink/10">
          {invoice.decided_by && <Row label={t("rejectedBy")}>{invoice.decided_by}</Row>}
          {invoice.decided_at && <Row label={t("date")}>{f.dateTime(invoice.decided_at)}</Row>}
        </dl>
      </>
    );
  }

  return (
    <section className="relative rounded-xl bg-paper shadow-order">
      <header className="flex items-baseline justify-between gap-3 border-b border-dashed border-ink/25 px-5 py-3 text-xs text-muted">
        <span className="font-semibold text-ink">{t("title")}</span>
        <span>{invoice.number}</span>
      </header>
      <div className="px-5 pb-5 pt-4">
        {body}
        {error !== null && (
          <p role="alert" className="mt-3 rounded-md bg-withheld/10 px-3 py-2 text-sm text-withheld">
            {text(error)}
          </p>
        )}
      </div>
      {sealed && <Seal amount={approved} stamp={stamped} />}
    </section>
  );
}

function AwaitingDecision({
  invoice,
  busy,
  run,
  keyFor,
  onApproved,
}: {
  invoice: Invoice;
  busy: boolean;
  run: (action: () => Promise<Invoice>, onDone?: () => void) => Promise<void>;
  keyFor: (signature: string) => string;
  onApproved: () => void;
}) {
  const t = useTranslations("order");
  const f = useFormat();
  const [amountText, setAmountText] = useState(f.amountInput(invoice.verified_amount));
  const [note, setNote] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");

  const typed = parseAmount(amountText);
  const amount = typed !== null && typed > 0 && typed <= invoice.amount ? typed : null;
  const differs = amount !== null && amount !== invoice.verified_amount;
  const noteMissing = differs && note.trim() === "";
  const canApprove = amount !== null && !noteMissing && !busy;

  if (rejecting) {
    return (
      <>
        <Heading>{t("rejectTitle")}</Heading>
        <label htmlFor="reason" className="mt-3 block text-sm font-semibold text-ink">
          {t("reason")}
        </label>
        <textarea
          id="reason"
          rows={4}
          autoFocus
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t("reasonPlaceholder")}
          className={`mt-1.5 ${inputClass}`}
        />
        <div className="mt-3 grid gap-2">
          <button
            type="button"
            disabled={busy || reason.trim() === ""}
            onClick={() =>
              run(() =>
                api.rejectInvoice(invoice.id, { rejectionReason: reason.trim() }, keyFor(`reject:${invoice.id}:${reason.trim()}`)),
              )
            }
            className={dangerButton}
          >
            {busy ? t("rejecting") : t("confirmRejection")}
          </button>
          <button type="button" disabled={busy} onClick={() => setRejecting(false)} className={secondaryButton}>
            {t("cancel")}
          </button>
        </div>
      </>
    );
  }

  function approve(approvedAmount: Cents) {
    const approvalNote = note.trim() || undefined;
    return run(
      () =>
        api.approveInvoice(
          invoice.id,
          { amount: approvedAmount, note: approvalNote },
          keyFor(`approve:${invoice.id}:${approvedAmount}:${approvalNote ?? ""}`),
        ),
      onApproved,
    );
  }

  return (
    <>
      <dl className="divide-y divide-ink/10">
        <Row label={t("payTo")}>{invoice.contractor.name}</Row>
        <div className="flex items-center justify-between gap-4 py-2">
          <dt>
            <label htmlFor="amount" className="text-sm text-muted">
              {t("amountToPay")}
            </label>
          </dt>
          {/* The euro sign sits where the language writes it: "€680.00", "680,00 €". */}
          <dd className="relative w-40">
            <span
              className={`pointer-events-none absolute inset-y-0 flex items-center text-base text-muted ${f.euroAfter ? "right-3" : "left-3"}`}
              aria-hidden
            >
              €
            </span>
            <input
              id="amount"
              inputMode="decimal"
              value={amountText}
              onChange={(e) => setAmountText(e.target.value)}
              aria-invalid={amount === null}
              aria-describedby={amount === null ? "amount-hint amount-confirmed" : "amount-confirmed"}
              className={`${inputClass} text-right text-xl font-extrabold ${f.euroAfter ? "pr-8" : "pl-7"}`}
            />
          </dd>
        </div>
        <Row label={t("withheld")}>
          {amount !== null ? (
            <span className={amount < invoice.amount ? "text-withheld" : ""}>{f.eur(sub(invoice.amount, amount))}</span>
          ) : (
            "–"
          )}
        </Row>
        <Row label={t("contractorReceives")} strong>
          <span aria-live="polite">{amount !== null ? f.eur(amount) : "–"}</span>
        </Row>
      </dl>
      {amount === null && (
        <p id="amount-hint" className="mt-1 text-sm text-withheld" aria-live="polite">
          {t("amountHint", { amount: f.eur(invoice.amount) })}
        </p>
      )}
      <p id="amount-confirmed" className="mt-1 text-xs text-muted">
        {t("confirmedBySensors", { amount: f.eur(invoice.verified_amount) })}
      </p>

      {differs && (
        <div className="mt-3">
          <label htmlFor="note" className="block text-sm font-semibold text-ink">
            {t("note")} <span className="font-normal text-muted">{t("noteRequired")}</span>
          </label>
          <textarea
            id="note"
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t("notePlaceholder")}
            className={`mt-1.5 ${inputClass}`}
          />
        </div>
      )}

      <div className="mt-4 grid gap-2">
        <button
          type="button"
          disabled={!canApprove}
          onClick={() => amount !== null && approve(amount)}
          className={primaryButton}
        >
          {busy ? t("approving") : amount !== null ? t("approveAmount", { amount: f.eurShort(amount) }) : t("approve")}
        </button>
        <button type="button" disabled={busy} onClick={() => setRejecting(true)} className={secondaryButton}>
          {t("reject")}
        </button>
      </div>
      <p className="mt-3 text-xs text-muted">{t("approveHint")}</p>
    </>
  );
}
