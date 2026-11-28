"use client";

import { useTranslations } from "next-intl";
import { AmountChange } from "@/components/AmountChange";
import { ErrorState, LoadingState } from "@/components/states";
import { FinancedBadge, StatusBadge, VerificationBadge } from "@/components/badges";
import { LineGlyphs } from "@/components/Dots";
import { ServiceIcon } from "@/components/services";
import { Link, useRouter } from "@/i18n/navigation";
import { api } from "@/lib/api";
import type { InvoiceListItem } from "@/lib/api/types";
import { currentMonth, toYmd } from "@/lib/format";
import { add, share, sub } from "@/lib/money";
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
      <span className="text-sm text-ink/70">{label}</span>
    </p>
  );
}

/** One strip for the month: invoices received, invoiced, confirmed, withheld. */
function MonthStrip({ invoices, month }: { invoices: InvoiceListItem[]; month: string }) {
  const t = useTranslations("inbox");
  const f = useFormat();
  const received = invoices.filter((inv) => toYmd(inv.received_at).slice(0, 7) === month);
  const invoiced = add(...received.map((inv) => inv.amount));
  const confirmed = add(...received.map((inv) => inv.verified_amount));
  const withheld = sub(invoiced, confirmed);
  const percent = share(confirmed, invoiced) * 100;
  return (
    <section className="mt-4 rounded-xl bg-paper px-5 py-4" aria-label={t("monthLabel", { month: f.monthName(month) })}>
      <div className="flex flex-wrap items-baseline gap-x-8 gap-y-2">
        <p className="text-sm font-semibold text-ink">{t("thisMonth")}</p>
        <Figure value={String(received.length)} label={t("invoices", { count: received.length })} />
        <Figure value={f.eurRound(invoiced)} label={t("invoiced")} />
        <Figure value={f.eurRound(confirmed)} label={t("confirmed")} tone="text-confirmed" />
        <Figure value={f.eurRound(withheld)} label={t("withheld")} tone="text-withheld" />
      </div>
      <div
        className="mt-3 flex h-1.5 gap-0.5 overflow-hidden rounded-md bg-ink/10"
        role="img"
        aria-label={t("share", { percent: Math.round(percent) })}
      >
        <span className="bg-confirmed" style={{ width: `${percent}%` }} />
        <span className="bg-withheld" style={{ width: `${100 - percent}%` }} />
      </div>
    </section>
  );
}

export function InvoiceInbox() {
  const t = useTranslations("inbox");
  const tc = useTranslations("common");
  const f = useFormat();
  const router = useRouter();
  // The clock is read with each fetch, not during render, so the page shell stays static.
  const { data: result, error, loading } = usePolling("officer-invoices", async () => ({
    invoices: await api.listInvoices(),
    month: currentMonth(),
  }));

  if (loading) return <LoadingState />;
  if (!result) return <ErrorState message={error ?? tc("couldNotLoad")} />;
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
        <p className="text-sm text-ink/70">{waiting.length > 0 ? waiting.join(" · ") : t("nothingWaiting")}</p>
      </div>

      <MonthStrip invoices={data} month={result.month} />

      {error && (
        <div className="mt-4">
          <ErrorState message={tc("couldNotRefresh", { error })} />
        </div>
      )}

      <div className="mt-4 overflow-x-auto rounded-xl bg-paper">
        <table className="w-full min-w-[1040px] text-sm">
          <thead>
            <tr className="border-b border-ink/10 text-left text-xs text-silent">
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
                  className={`cursor-pointer hover:bg-limestone/60 ${closed ? "text-ink/70" : "text-ink"}`}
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
                    <AmountChange amount={inv.amount} verified={inv.verified_amount} />
                  </td>
                  <td className="px-3 py-3">
                    <LineGlyphs service={inv.service_type} counts={inv.line_counts} />
                  </td>
                  <td className="px-3 py-3">
                    <VerificationBadge status={inv.status} verification={inv.verification_status} counts={inv.line_counts} />
                  </td>
                  <td className="py-3 pl-3 pr-5">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={inv.status} />
                      {inv.status === "financed" && <FinancedBadge />}
                    </span>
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
