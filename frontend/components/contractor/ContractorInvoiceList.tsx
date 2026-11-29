"use client";

import { useTranslations } from "next-intl";
import { AmountChange } from "@/components/AmountChange";
import { ApiProblem, LoadingState } from "@/components/states";
import { AdvanceAvailableBadge, StatusBadge } from "@/components/badges";
import { CityMap } from "@/components/CityMap";
import { Link, useRouter } from "@/i18n/navigation";
import { api } from "@/lib/api";
import type { MyInvoiceListItem, Party } from "@/lib/api/types";
import { add, ZERO, type Cents } from "@/lib/money";
import { useFormat } from "@/lib/useFormat";
import { usePartyName } from "@/lib/usePartyName";
import { usePolling } from "@/lib/usePolling";

const DAY_MS = 86_400_000;

const advanceOpen = (inv: MyInvoiceListItem) => inv.status === "approved" && inv.financing?.status === "offered";
const awaitingDecision = (inv: MyInvoiceListItem) => inv.status === "received" || inv.status === "verified";

/** Advance available first, then awaiting decision, then awaiting payment, closed last. */
function rank(inv: MyInvoiceListItem): number {
  if (advanceOpen(inv)) return 0;
  if (awaitingDecision(inv)) return 1;
  if (inv.status === "approved" || inv.status === "financed") return 2;
  return 3;
}

/** Money that reached the contractor in the last 30 days: municipality payments, bank advances and remainders. */
function receivedLast30Days(invoices: MyInvoiceListItem[], now: number): Cents {
  const recent = (at: string | null | undefined) => at != null && now - Date.parse(at) <= 30 * DAY_MS;
  let total = ZERO;
  for (const inv of invoices) {
    const offer = inv.financing;
    if (offer && recent(offer.paid_at)) total = add(total, offer.net_amount);
    if (offer && recent(offer.remainder_paid_at)) total = add(total, offer.remainder_amount);
    const p = inv.payment;
    if (p && p.payee === "contractor" && recent(p.paid_at)) total = add(total, p.amount);
  }
  return total;
}

/** What the contractor still expects: approved invoices in full, and the remainder of financed ones. */
function stillExpected(invoices: MyInvoiceListItem[]): Cents {
  let total = ZERO;
  for (const inv of invoices) {
    if (inv.status === "approved" && inv.approved_amount !== null) total = add(total, inv.approved_amount);
    if (inv.status === "financed" && inv.financing) total = add(total, inv.financing.remainder_amount);
  }
  return total;
}

function Stat({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-xl border border-ink/10 bg-paper px-5 py-4">
      <p className="text-sm text-muted">{label}</p>
      <p className="mt-1 text-xl font-semibold text-ink">{value}</p>
      <p className="mt-1 text-xs text-muted">{hint}</p>
    </div>
  );
}

/** "Available today" is the hero only while an advance offer is open. */
function AvailableToday({ amount, bank }: { amount: Cents; bank: Party | undefined }) {
  const t = useTranslations("contractorList");
  const nameOf = usePartyName();
  const f = useFormat();
  if (amount <= 0 || !bank) {
    return <Stat label={t("availableToday")} value={t("noAdvance")} hint={t("noAdvanceHint")} />;
  }
  return (
    <div className="rounded-xl bg-night px-5 py-4 text-paper">
      <p className="text-sm text-paper/75">{t("availableToday")}</p>
      <p className="mt-1 text-5xl font-extrabold tracking-tight text-lamp">{f.eur(amount)}</p>
      <p className="mt-1 text-xs text-paper/75">{t("advanceHint", { bank: nameOf(bank) })}</p>
    </div>
  );
}

export function ContractorInvoiceList() {
  const t = useTranslations("contractorList");
  const f = useFormat();
  const router = useRouter();
  // The signed-in contractor's own invoices: the session decides whose, no id is sent.
  // The clock is read with each fetch, not during render, so the page shell stays static.
  const { data: result, error, loading } = usePolling("my-invoices", async () => ({
    invoices: await api.getMyInvoices(),
    fetchedAt: Date.now(),
  }));

  if (loading) return <LoadingState />;
  if (!result) return error ? <ApiProblem error={error} /> : null;
  const data = result.invoices;

  const invoices = [...data].sort((a, b) => rank(a) - rank(b) || b.received_at.localeCompare(a.received_at));
  const openOffers = data.filter(advanceOpen).flatMap((inv) => (inv.financing ? [inv.financing] : []));
  const availableToday = add(...openOffers.map((offer) => offer.net_amount));
  const awaitingPayment = stillExpected(data);
  const paidRecently = receivedLast30Days(data, result.fetchedAt);

  return (
    <>
      <h1 className="text-3xl font-extrabold tracking-tight text-ink">{t("title")}</h1>

      <div className="mt-5 grid items-stretch gap-3 md:grid-cols-3">
        <AvailableToday amount={availableToday} bank={openOffers[0]?.bank} />
        <Stat label={t("awaitingPayment")} value={f.eur(awaitingPayment)} hint={t("awaitingPaymentHint")} />
        <Stat label={t("paidRecently")} value={f.eur(paidRecently)} hint={t("paidRecentlyHint")} />
      </div>

      <div className="mt-5">
        <CityMap view="own" />
      </div>

      {error && (
        <div className="mt-4">
          <ApiProblem error={error} />
        </div>
      )}

      <div className="mt-5 overflow-x-auto rounded-xl bg-paper">
        <table className="w-full min-w-[820px] text-sm">
          <thead>
            <tr className="border-b border-ink/10 text-left text-xs text-muted">
              <th className="py-3 pl-5 pr-3 font-semibold">{t("invoice")}</th>
              <th className="px-3 py-3 font-semibold">{t("contract")}</th>
              <th className="px-3 py-3 font-semibold">{t("period")}</th>
              <th className="px-3 py-3 text-right font-semibold">{t("amounts")}</th>
              <th className="py-3 pl-3 pr-5 font-semibold">{t("status")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink/10">
            {invoices.map((inv) => {
              const closed = rank(inv) === 3;
              return (
                <tr
                  key={inv.id}
                  onClick={() => router.push(`/contractor/invoices/${inv.id}`)}
                  className={`cursor-pointer hover:bg-limestone/60 ${closed ? "text-muted" : "text-ink"}`}
                >
                  <td className="py-3.5 pl-5 pr-3">
                    <Link
                      href={`/contractor/invoices/${inv.id}`}
                      onClick={(e) => e.stopPropagation()}
                      className="whitespace-nowrap font-semibold text-ink hover:underline"
                    >
                      {inv.number}
                    </Link>
                  </td>
                  <td className="whitespace-nowrap px-3 py-3.5">{inv.contract_number}</td>
                  <td className="whitespace-nowrap px-3 py-3.5">{f.period(inv.period_start, inv.period_end)}</td>
                  <td className="px-3 py-3.5 text-right">
                    {inv.result === "withheld" ? (
                      // The sensor result is withheld until the municipality decides.
                      <span className="font-semibold">{f.eur(inv.amount)}</span>
                    ) : (
                      <AmountChange amount={inv.amount} verified={inv.verified_amount} />
                    )}
                  </td>
                  <td className="py-3.5 pl-3 pr-5">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge status={inv.status} financing={inv.financing} payment_pending={inv.payment_pending} />
                      {advanceOpen(inv) && inv.financing && (
                        <AdvanceAvailableBadge amount={f.eur(inv.financing.net_amount)} />
                      )}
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
