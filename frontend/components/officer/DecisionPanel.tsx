"use client";

import { Banknote, Landmark } from "lucide-react";
import { useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import type { Invoice } from "@/lib/api/types";
import { formatDateTime, formatEUR } from "@/lib/format";

const BANK_NAME = "Bank of Cyprus";

const inputClass =
  "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 shadow-sm outline-none placeholder:text-slate-400 focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20";
const primaryButton =
  "inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:cursor-not-allowed disabled:bg-slate-300";
const secondaryButton =
  "inline-flex w-full items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50";
const dangerButton =
  "inline-flex w-full items-center justify-center rounded-lg bg-red-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-slate-300";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-sm">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-right font-medium text-slate-900">{children}</dd>
    </div>
  );
}

function PanelTitle({ children }: { children: ReactNode }) {
  return <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500">{children}</h2>;
}

interface Props {
  invoice: Invoice;
  /** Called with the server response after a successful action. */
  onChange: (invoice: Invoice) => void;
}

export function DecisionPanel({ invoice, onChange }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<Invoice>) {
    setBusy(true);
    setError(null);
    try {
      onChange(await action());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }

  let body: ReactNode;
  if (invoice.status === "received" || invoice.status === "verified") {
    body = <AwaitingDecision invoice={invoice} busy={busy} run={run} />;
  } else if (invoice.status === "approved" || invoice.status === "financed") {
    const financed = invoice.status === "financed";
    const amount = invoice.approved_amount ?? invoice.verified_amount;
    body = (
      <>
        <PanelTitle>{financed ? "Financed by BoC" : "Approved, awaiting payment"}</PanelTitle>
        <p className="mt-2 text-3xl font-semibold tabular-nums tracking-tight text-slate-900">{formatEUR(amount)}</p>
        {financed && (
          <p className="mt-3 flex gap-2 rounded-lg bg-indigo-50 p-3 text-sm text-indigo-900">
            <Landmark className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            The contractor received an advance from Bank of Cyprus. This payment repays the bank.
          </p>
        )}
        <dl className="mt-3 divide-y divide-slate-100">
          <Row label="Payee">{financed ? BANK_NAME : invoice.contractor.name}</Row>
          {invoice.amount - amount > 0 && <Row label="Withheld">{formatEUR(invoice.amount - amount)}</Row>}
          {invoice.decided_at && <Row label="Approved">{formatDateTime(invoice.decided_at)}</Row>}
        </dl>
        {invoice.note && <p className="mt-2 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">Note: {invoice.note}</p>}
        <button type="button" disabled={busy} onClick={() => run(() => api.payInvoice(invoice.id))} className={`mt-4 ${primaryButton}`}>
          <Banknote className="h-4 w-4" aria-hidden />
          {busy ? "Paying…" : `Pay ${formatEUR(amount)}`}
        </button>
        {!financed && (
          <p className="mt-3 text-xs text-slate-500">
            Until you pay, the contractor can take an early advance from Bank of Cyprus.
          </p>
        )}
      </>
    );
  } else if (invoice.status === "paid" && invoice.payment) {
    const p = invoice.payment;
    body = (
      <>
        <PanelTitle>Paid</PanelTitle>
        <p className="mt-2 text-3xl font-semibold tabular-nums tracking-tight text-emerald-700">{formatEUR(p.amount)}</p>
        <dl className="mt-3 divide-y divide-slate-100">
          <Row label="Date">{formatDateTime(p.paid_at)}</Row>
          <Row label="Payee">{p.payee_name}</Row>
          <Row label="Payment reference">
            <span className="font-mono text-[13px]">{p.reference}</span>
          </Row>
          {invoice.amount - p.amount > 0 && <Row label="Not paid">{formatEUR(invoice.amount - p.amount)}</Row>}
        </dl>
        {p.payee === "bank" && (
          <p className="mt-3 text-xs text-slate-500">This payment repaid the Bank of Cyprus advance.</p>
        )}
      </>
    );
  } else {
    body = (
      <>
        <PanelTitle>Rejected</PanelTitle>
        <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-800">{invoice.rejection_reason}</p>
        <dl className="mt-3 divide-y divide-slate-100">
          {invoice.decided_by && <Row label="Rejected by">{invoice.decided_by}</Row>}
          {invoice.decided_at && <Row label="Date">{formatDateTime(invoice.decided_at)}</Row>}
        </dl>
      </>
    );
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      {body}
      {error && (
        <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      )}
    </section>
  );
}

function AwaitingDecision({
  invoice,
  busy,
  run,
}: {
  invoice: Invoice;
  busy: boolean;
  run: (action: () => Promise<Invoice>) => Promise<void>;
}) {
  const [amountText, setAmountText] = useState(invoice.verified_amount.toFixed(2));
  const [note, setNote] = useState("");
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");

  const amount = Number(amountText.replace(",", "."));
  const amountValid = amountText.trim() !== "" && Number.isFinite(amount) && amount > 0 && amount <= invoice.amount;
  const differs = amountValid && Math.abs(amount - invoice.verified_amount) >= 0.005;
  const noteMissing = differs && note.trim() === "";
  const canApprove = amountValid && !noteMissing && !busy;

  if (rejecting) {
    return (
      <>
        <PanelTitle>Reject invoice</PanelTitle>
        <label htmlFor="reason" className="mt-3 block text-sm font-medium text-slate-900">
          Reason for rejection
        </label>
        <textarea
          id="reason"
          rows={4}
          autoFocus
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="The contractor will see this reason."
          className={`mt-1.5 ${inputClass}`}
        />
        <div className="mt-3 grid gap-2">
          <button
            type="button"
            disabled={busy || reason.trim() === ""}
            onClick={() => run(() => api.rejectInvoice(invoice.id, { rejectionReason: reason.trim() }))}
            className={dangerButton}
          >
            {busy ? "Rejecting…" : "Confirm rejection"}
          </button>
          <button type="button" disabled={busy} onClick={() => setRejecting(false)} className={secondaryButton}>
            Cancel
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      <PanelTitle>Your decision</PanelTitle>
      <label htmlFor="amount" className="mt-3 block text-sm font-medium text-slate-900">
        Amount to pay
      </label>
      <div className="relative mt-1.5">
        <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-lg text-slate-500">€</span>
        <input
          id="amount"
          inputMode="decimal"
          value={amountText}
          onChange={(e) => setAmountText(e.target.value)}
          aria-invalid={!amountValid}
          className={`${inputClass} py-2.5 pl-8 text-xl font-semibold tabular-nums`}
        />
      </div>
      {amountValid ? (
        <p className="mt-2 text-sm text-slate-700" aria-live="polite">
          Contractor receives <span className="font-semibold">{formatEUR(amount)}</span>
          {invoice.amount - amount > 0 && (
            <>
              {" · "}
              <span className="font-semibold">{formatEUR(invoice.amount - amount)}</span> withheld
            </>
          )}
        </p>
      ) : (
        <p className="mt-2 text-sm text-red-700" aria-live="polite">
          Enter an amount up to {formatEUR(invoice.amount)}.
        </p>
      )}
      <p className="mt-1 text-xs text-slate-500">Confirmed by sensors: {formatEUR(invoice.verified_amount)}</p>

      {differs && (
        <div className="mt-3">
          <label htmlFor="note" className="block text-sm font-medium text-slate-900">
            Note <span className="font-normal text-slate-500">(required: the amount differs from the confirmed amount)</span>
          </label>
          <textarea
            id="note"
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Why are you paying a different amount?"
            className={`mt-1.5 ${inputClass}`}
          />
        </div>
      )}

      <div className="mt-4 grid gap-2">
        <button
          type="button"
          disabled={!canApprove}
          onClick={() => run(() => api.approveInvoice(invoice.id, { amount, note: note.trim() || undefined }))}
          className={primaryButton}
        >
          {busy ? "Approving…" : amountValid ? `Approve ${formatEUR(amount)}` : "Approve"}
        </button>
        <button type="button" disabled={busy} onClick={() => setRejecting(true)} className={secondaryButton}>
          Reject
        </button>
      </div>
      <p className="mt-3 text-xs text-slate-500">Approving does not pay. Payment is a separate step.</p>
    </>
  );
}
