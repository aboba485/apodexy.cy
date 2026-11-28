"use client";

import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import type { Invoice } from "@/lib/api/types";
import { parseAmount } from "@/lib/format";
import { useFormat } from "@/lib/useFormat";

const inputClass =
  "w-full rounded-md border border-ink/20 bg-paper px-3 py-2 text-sm text-ink outline-none placeholder:text-silent focus:border-night focus:ring-2 focus:ring-night/20";
const primaryButton =
  "inline-flex w-full items-center justify-center rounded-md bg-night px-4 py-3 text-center text-sm font-semibold text-paper hover:bg-night/90 disabled:cursor-not-allowed disabled:bg-silent";
const secondaryButton =
  "inline-flex w-full items-center justify-center rounded-md border border-ink/20 bg-paper px-4 py-2.5 text-sm font-semibold text-ink hover:bg-limestone disabled:opacity-50";
const dangerButton =
  "inline-flex w-full items-center justify-center rounded-md bg-withheld px-4 py-3 text-sm font-semibold text-paper hover:bg-withheld/90 disabled:cursor-not-allowed disabled:bg-silent";

function Row({ label, children, strong }: { label: string; children: ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 text-sm">
      <dt className="text-ink/70">{label}</dt>
      <dd className={`text-right text-ink ${strong ? "text-base font-extrabold" : "font-semibold"}`}>{children}</dd>
    </div>
  );
}

function Heading({ children }: { children: ReactNode }) {
  return <h2 className="text-base font-semibold text-ink">{children}</h2>;
}

/**
 * Round outline seal, stamped onto the order when the officer approves.
 * `stamp` plays the landing animation; otherwise the seal is simply there.
 */
function Seal({ amount, stamp }: { amount: number; stamp: boolean }) {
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
  const bank = tc("bank");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // True only when this officer just approved here: the seal lands once, then stays.
  const [stamped, setStamped] = useState(false);

  async function run(action: () => Promise<Invoice>, onDone?: () => void) {
    setBusy(true);
    setError(null);
    try {
      const updated = await action();
      onDone?.();
      onChange(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : tc("somethingWrong"));
    } finally {
      setBusy(false);
    }
  }

  const approved = invoice.approved_amount ?? invoice.verified_amount;
  const sealed = invoice.status === "approved" || invoice.status === "financed" || invoice.status === "paid";

  let body: ReactNode;
  if (invoice.status === "received" || invoice.status === "verified") {
    body = <AwaitingDecision invoice={invoice} busy={busy} run={run} onApproved={() => setStamped(true)} />;
  } else if (invoice.status === "approved" || invoice.status === "financed") {
    const financed = invoice.status === "financed";
    const payee = financed ? bank : invoice.contractor.name;
    body = (
      <>
        <div className="min-h-[104px] pr-[132px]">
          <Heading>{financed ? t("financedTitle") : t("approvedTitle")}</Heading>
          <p className="mt-1 text-3xl font-extrabold tracking-tight text-ink">{f.eur(approved)}</p>
        </div>
        {financed && (
          <p className="mt-2 rounded-md bg-limestone p-3 text-sm text-ink">
            {t("financedNote", { bank })}
          </p>
        )}
        <dl className="mt-2 divide-y divide-ink/10">
          <Row label={t("payTo")}>{payee}</Row>
          {invoice.amount - approved > 0 && (
            <Row label={t("withheld")}>
              <span className="text-withheld">{f.eur(invoice.amount - approved)}</span>
            </Row>
          )}
          {invoice.decided_at && <Row label={t("approvedOn")}>{f.dateTime(invoice.decided_at)}</Row>}
        </dl>
        {invoice.note && (
          <p className="mt-2 rounded-md bg-limestone p-3 text-sm text-ink">{t("noteText", { note: invoice.note })}</p>
        )}
        <button type="button" disabled={busy} onClick={() => run(() => api.payInvoice(invoice.id))} className={`mt-4 ${primaryButton}`}>
          {busy ? t("paying") : t("pay", { amount: f.eurShort(approved), payee })}
        </button>
        {!financed && (
          <p className="mt-3 text-xs text-silent">
            {t("advanceHint", { bank })}
          </p>
        )}
      </>
    );
  } else if (invoice.status === "paid" && invoice.payment) {
    const p = invoice.payment;
    body = (
      <>
        <div className="min-h-[104px] pr-[132px]">
          <Heading>{t("paidTitle")}</Heading>
          <p className="mt-1 text-3xl font-extrabold tracking-tight text-confirmed">{f.eur(p.amount)}</p>
        </div>
        <dl className="mt-2 divide-y divide-ink/10">
          <Row label={t("paidTo")}>{p.payee === "bank" ? bank : p.payee_name}</Row>
          <Row label={t("date")}>{f.dateTime(p.paid_at)}</Row>
          <Row label={t("reference")}>
            <span className="whitespace-nowrap">{p.reference}</span>
          </Row>
          {invoice.amount - p.amount > 0 && (
            <Row label={t("notPaid")}>
              <span className="text-withheld">{f.eur(invoice.amount - p.amount)}</span>
            </Row>
          )}
        </dl>
        {p.payee === "bank" && <p className="mt-3 text-xs text-silent">{t("repaidNote", { bank })}</p>}
      </>
    );
  } else {
    body = (
      <>
        <Heading>{t("rejectedTitle")}</Heading>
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
      <header className="flex items-baseline justify-between gap-3 border-b border-dashed border-ink/25 px-5 py-3 text-xs text-silent">
        <span className="font-semibold text-ink">{t("title")}</span>
        <span>{invoice.number}</span>
      </header>
      <div className="px-5 pb-5 pt-4">
        {body}
        {error && (
          <p role="alert" className="mt-3 rounded-md bg-withheld/10 px-3 py-2 text-sm text-withheld">
            {error}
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
  onApproved,
}: {
  invoice: Invoice;
  busy: boolean;
  run: (action: () => Promise<Invoice>, onDone?: () => void) => Promise<void>;
  onApproved: () => void;
}) {
  const t = useTranslations("order");
  const f = useFormat();
  const [amountText, setAmountText] = useState(f.amountInput(invoice.verified_amount));
  const [note, setNote] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");

  const amount = parseAmount(amountText);
  const amountValid = Number.isFinite(amount) && amount > 0 && amount <= invoice.amount;
  const differs = amountValid && Math.abs(amount - invoice.verified_amount) >= 0.005;
  const noteMissing = differs && note.trim() === "";
  const canApprove = amountValid && !noteMissing && !busy;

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
            onClick={() => run(() => api.rejectInvoice(invoice.id, { rejectionReason: reason.trim() }))}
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

  return (
    <>
      <dl className="divide-y divide-ink/10">
        <Row label={t("payTo")}>{invoice.contractor.name}</Row>
        <div className="flex items-center justify-between gap-4 py-2">
          <dt>
            <label htmlFor="amount" className="text-sm text-ink/70">
              {t("amountToPay")}
            </label>
          </dt>
          <dd className="relative w-40">
            <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-base text-silent">€</span>
            <input
              id="amount"
              inputMode="decimal"
              value={amountText}
              onChange={(e) => setAmountText(e.target.value)}
              aria-invalid={!amountValid}
              className={`${inputClass} pl-7 text-right text-xl font-extrabold`}
            />
          </dd>
        </div>
        <Row label={t("withheld")}>
          {amountValid ? (
            <span className={invoice.amount - amount > 0 ? "text-withheld" : ""}>{f.eur(invoice.amount - amount)}</span>
          ) : (
            "–"
          )}
        </Row>
        <Row label={t("contractorReceives")} strong>
          <span aria-live="polite">{amountValid ? f.eur(amount) : "–"}</span>
        </Row>
      </dl>
      {!amountValid && (
        <p className="mt-1 text-sm text-withheld" aria-live="polite">
          {t("amountHint", { amount: f.eur(invoice.amount) })}
        </p>
      )}
      <p className="mt-1 text-xs text-silent">{t("confirmedBySensors", { amount: f.eur(invoice.verified_amount) })}</p>

      {differs && (
        <div className="mt-3">
          <label htmlFor="note" className="block text-sm font-semibold text-ink">
            {t("note")} <span className="font-normal text-ink/70">{t("noteRequired")}</span>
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
          onClick={() =>
            run(() => api.approveInvoice(invoice.id, { amount, note: note.trim() || undefined }), onApproved)
          }
          className={primaryButton}
        >
          {busy ? t("approving") : amountValid ? t("approveAmount", { amount: f.eurShort(amount) }) : t("approve")}
        </button>
        <button type="button" disabled={busy} onClick={() => setRejecting(true)} className={secondaryButton}>
          {t("reject")}
        </button>
      </div>
      <p className="mt-3 text-xs text-silent">{t("approveHint")}</p>
    </>
  );
}
