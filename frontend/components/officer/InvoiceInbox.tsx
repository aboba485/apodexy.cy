"use client";

import { useTranslations } from "next-intl";
import { AmountChange } from "@/components/AmountChange";
import { ApiProblem, LoadingState } from "@/components/states";
import { StatusBadge, VerificationBadge } from "@/components/badges";
import { CityMap } from "@/components/CityMap";
import { LineGlyphs } from "@/components/Dots";
import { ServiceIcon } from "@/components/services";
import { Link, useRouter } from "@/i18n/navigation";
import { api } from "@/lib/api";
import type { InvoiceListItem } from "@/lib/api/types";
import { currentMonth, toYmd } from "@/lib/format";
import { add, share, sub, type Cents } from "@/lib/money";
import { useFormat } from "@/lib/useFormat";
import { usePolling } from "@/lib/usePolling";

const awaitingDecision = (inv: InvoiceListItem) => inv.status === "received" || inv.status === "verified";
const awaitingPayment = (inv: InvoiceListItem) => inv.status === "approved" || inv.status === "financed";

/** Needs review first, then fully verified, then approved, closed last. */
function rank(inv: InvoiceListItem): number {
  if (awaitingDecision(inv)) return inv.verification_status === "needs_review" ? 0 : 1;
  if (awaitingPayment(inv)) return 2;
  return 3;
}

function Figure({ value, label, tone = "text-ink" }: { value: string; label: string; tone?: string }) {
  return (
    <p className="flex items-baseline gap-2 whitespace-nowrap">
      <span className={`text-xl font-extrabold tracking-tight ${tone}`}>{value}</span>
      <span className="text-sm text-muted">{label}</span>
    </p>
  );
}

/** What happened to the money invoiced in one month. The four parts add up to `invoiced`. */
interface MonthTotals {
  count: number;
  invoiced: Cents;
  /** Decided invoices: the part the sensors confirmed. */
  confirmed: Cents;
  /** Decided invoices: the part the sensors did not confirm. The only part called "withheld". */
  withheld: Cents;
  /** Invoices the officer rejected, in full. */
  rejected: Cents;
  /** Invoices still awaiting a decision, in full: nothing is confirmed or withheld until then. */
  undecided: Cents;
}

// TODO(backend): take these totals from the API once it returns these four parts, instead of
// summing the inbox list, which the backend may page or filter.
function monthTotals(invoices: InvoiceListItem[], month: string): MonthTotals {
  const received = invoices.filter((inv) => toYmd(inv.received_at).slice(0, 7) === month);
  const sum = (list: InvoiceListItem[], pick: (inv: InvoiceListItem) => Cents) => add(...list.map(pick));
  const undecided = received.filter(awaitingDecision);
  const rejected = received.filter((inv) => inv.status === "rejected");
  const decided = received.filter((inv) => !awaitingDecision(inv) && inv.status !== "rejected");
  return {
    count: received.length,
    invoiced: sum(received, (inv) => inv.amount),
    confirmed: sum(decided, (inv) => inv.verified_amount),
    withheld: sum(decided, (inv) => sub(inv.amount, inv.verified_amount)),
    rejected: sum(rejected, (inv) => inv.amount),
    undecided: sum(undecided, (inv) => inv.amount),
  };
}

/** The parts of the bar, in order. Only the sensors' "not confirmed" is red. */
const PARTS: { key: "confirmed" | "withheld" | "rejected" | "undecided"; bar: string; tone: string; always: boolean }[] = [
  { key: "confirmed", bar: "bg-confirmed", tone: "text-confirmed", always: true },
  { key: "withheld", bar: "bg-withheld", tone: "text-withheld", always: true },
  { key: "rejected", bar: "bg-silent", tone: "text-ink", always: false },
  { key: "undecided", bar: "bg-night", tone: "text-ink", always: false },
];

/** One strip for the month: invoices received and what became of the invoiced amount. */
function MonthStrip({ invoices, month }: { invoices: InvoiceListItem[]; month: string }) {
  const t = useTranslations("inbox");
  const f = useFormat();
  const totals = monthTotals(invoices, month);
  const label = t("monthLabel", { month: f.monthName(month) });

  // Nothing invoiced: one line, and no bar that would have nothing to show.
  if (totals.invoiced <= 0) {
    return (
      <section className="mt-4 rounded-xl bg-paper px-5 py-4" aria-label={label}>
        <p className="text-sm text-ink">
          <span className="font-semibold">{t("thisMonth")}</span>
          <span className="text-muted"> · {t("emptyMonth", { month: f.monthName(month) })}</span>
        </p>
      </section>
    );
  }

  const parts = PARTS.filter((part) => part.always || totals[part.key] > 0);
  return (
    <section className="mt-4 rounded-xl bg-paper px-5 py-4" aria-label={label}>
      <div className="flex flex-wrap items-baseline gap-x-8 gap-y-2">
        <p className="text-sm font-semibold text-ink">{t("thisMonth")}</p>
        <Figure value={String(totals.count)} label={t("invoices", { count: totals.count })} />
        <Figure value={f.eurRound(totals.invoiced)} label={t("invoiced")} />
        {parts.map((part) => (
          <Figure key={part.key} value={f.eurRound(totals[part.key])} label={t(part.key)} tone={part.tone} />
        ))}
      </div>
      <div className="mt-3 flex h-1.5 gap-0.5 overflow-hidden rounded-md bg-ink/10" aria-hidden>
        {parts.map((part) =>
          totals[part.key] > 0 ? (
            <span key={part.key} className={part.bar} style={{ width: `${share(totals[part.key], totals.invoiced) * 100}%` }} />
          ) : null,
        )}
      </div>
    </section>
  );
}

export function InvoiceInbox() {
  const t = useTranslations("inbox");
  const f = useFormat();
  const router = useRouter();
  // The clock is read with each fetch, not during render, so the page shell stays static.
  const { data: result, error, loading } = usePolling("officer-invoices", async () => ({
    invoices: await api.listInvoices(),
    month: currentMonth(),
  }));

  if (loading) return <LoadingState />;
  if (!result) return error ? <ApiProblem error={error} /> : null;
  const data = result.invoices;

  const invoices = [...data].sort((a, b) => rank(a) - rank(b) || b.received_at.localeCompare(a.received_at));
  const toDecide = data.filter(awaitingDecision).length;
  const toPay = data.filter(awaitingPayment).length;
  const waiting = [
    toDecide > 0 ? t("awaitingDecision", { count: toDecide }) : null,
    toPay > 0 ? t("awaitingPayment", { count: toPay }) : null,
  ].filter(Boolean);

  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h1 className="text-3xl font-extrabold tracking-tight text-ink">{t("title")}</h1>
        <p className="text-sm text-muted">{waiting.length > 0 ? waiting.join(" · ") : t("nothingWaiting")}</p>
      </div>

      <MonthStrip invoices={data} month={result.month} />

      <div className="mt-4">
        <CityMap view="city" />
      </div>

      {error && (
        <div className="mt-4">
          <ApiProblem error={error} />
        </div>
      )}

      <div className="mt-4 overflow-x-auto rounded-xl bg-paper">
        <table className="w-full min-w-[1040px] text-sm">
          <thead>
            <tr className="border-b border-ink/10 text-left text-xs text-muted">
              <th className="py-3 pl-5 pr-3 font-semibold">{t("contractor")}</th>
              <th className="px-3 py-3 font-semibold">{t("invoice")}</th>
              <th className="px-3 py-3 font-semibold">{t("period")}</th>
              <th className="px-3 py-3 text-right font-semibold">{t("amounts")}</th>
              <th className="px-3 py-3 font-semibold">{t("lines")}</th>
              <th className="px-3 py-3 font-semibold">{t("check")}</th>
              <th className="py-3 pl-3 pr-5 font-semibold">{t("status")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink/10">
            {invoices.map((inv) => {
              const open = awaitingDecision(inv);
              const closed = rank(inv) === 3;
              return (
                <tr
                  key={inv.id}
                  onClick={() => router.push(`/officer/invoices/${inv.id}`)}
                  className={`cursor-pointer hover:bg-limestone/60 ${closed ? "text-muted" : "text-ink"}`}
                >
                  {/* Invoices awaiting a decision carry a night-coloured left edge. */}
                  <td className={`py-3 pl-4 pr-3 ${open ? "border-l-4 border-night font-semibold" : "border-l-4 border-transparent"}`}>
                    <span className="flex items-center gap-2.5">
                      <ServiceIcon type={inv.service_type} className={`h-4 w-4 ${closed ? "text-silent" : "text-ink"}`} />
                      {/* Long names end in an ellipsis on a narrow screen; the full name is in the tooltip. */}
                      <span className="max-w-44 truncate min-[1600px]:max-w-none" title={inv.contractor.name}>
                        {inv.contractor.name}
                      </span>
                    </span>
                  </td>
                  <td className="px-3 py-3">
                    <Link
                      href={`/officer/invoices/${inv.id}`}
                      onClick={(e) => e.stopPropagation()}
                      className="whitespace-nowrap font-semibold text-ink hover:underline"
                    >
                      {inv.number}
                    </Link>
                  </td>
                  <td className="whitespace-nowrap px-3 py-3">{f.period(inv.period_start, inv.period_end)}</td>
                  <td className="px-3 py-3 text-right">
                    {/* Not checked yet: only what was invoiced, never "confirmed 0". */}
                    {inv.verification_status === "pending" ? (
                      <span className="font-semibold text-ink">{f.eur(inv.amount)}</span>
                    ) : (
                      <AmountChange amount={inv.amount} verified={inv.verified_amount} />
                    )}
                  </td>
                  <td className="px-3 py-3">
                    <LineGlyphs service={inv.service_type} counts={inv.line_counts} />
                  </td>
                  <td className="px-3 py-3">
                    <VerificationBadge status={inv.status} verification={inv.verification_status} counts={inv.line_counts} />
                  </td>
                  <td className="py-3 pl-3 pr-5">
                    <StatusBadge status={inv.status} financing={inv.financing} payment_pending={inv.payment_pending} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
