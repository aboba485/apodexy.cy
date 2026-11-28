"use client";

import {
  Banknote,
  Cctv,
  ChevronLeft,
  ChevronRight,
  FileText,
  Lightbulb,
  MonitorPlay,
  Radio,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useState, type ComponentType } from "react";
import { SiteHeader } from "@/components/AppShell";
import { api } from "@/lib/api";
import type { PublicPayment, PublicServiceTotal, ServiceType } from "@/lib/api/types";
import { currentMonth, formatDay, formatEURRound, formatMonth, plural } from "@/lib/format";
import { usePolling } from "@/lib/usePolling";

type Icon = ComponentType<{ className?: string; "aria-hidden"?: boolean }>;

const SERVICES: Record<ServiceType, { label: string; icon: Icon }> = {
  lighting: { label: "Street lights", icon: Lightbulb },
  waste: { label: "Waste collection", icon: Trash2 },
  camera: { label: "Cameras", icon: Cctv },
  info_screen: { label: "Info screens", icon: MonitorPlay },
};

const STEPS: { icon: Icon; title: string; text: string }[] = [
  { icon: FileText, title: "Contractor sends invoice", text: "Each job is listed with the street light or bin it was done on." },
  { icon: Radio, title: "City sensors check the work", text: "Smart Nicosia sensors show whether the lamp is back on or the bin was emptied." },
  { icon: Banknote, title: "City pays only what's confirmed", text: "Work the sensors cannot confirm is not paid." },
];

function BigNumber({ label, value, tone, hint }: { label: string; value: string; tone: string; hint?: string }) {
  return (
    <div className="rounded-xl border border-ink/10 bg-paper p-5">
      <p className="text-sm text-ink/70">{label}</p>
      <p className={`mt-1 text-3xl font-semibold tabular-nums tracking-tight ${tone}`}>{value}</p>
      {hint && <p className="mt-1 text-xs text-silent">{hint}</p>}
    </div>
  );
}

function ServiceTile({ total }: { total: PublicServiceTotal }) {
  const service = SERVICES[total.service_type];
  const empty = total.jobs === 0;
  return (
    <li className={`rounded-xl border border-ink/10 bg-paper p-4 ${empty ? "opacity-60" : ""}`}>
      <span
        className={`flex h-10 w-10 items-center justify-center rounded-xl ${
          empty ? "bg-limestone text-silent" : "bg-confirmed/10 text-confirmed"
        }`}
      >
        <service.icon className="h-5 w-5" aria-hidden />
      </span>
      <p className="mt-3 text-sm font-semibold text-ink">{service.label}</p>
      {empty ? (
        <p className="mt-1 text-sm text-silent">No payments this month</p>
      ) : (
        <>
          <p className="mt-1 text-xl font-semibold tabular-nums tracking-tight text-ink">
            {formatEURRound(total.paid_amount)} <span className="text-sm font-normal text-silent">paid</span>
          </p>
          <p className="mt-0.5 text-sm text-ink/70">
            {plural(total.jobs, "job")} · <span className="text-confirmed">{total.jobs_confirmed} confirmed</span>
          </p>
        </>
      )}
    </li>
  );
}

function PaymentRow({ payment }: { payment: PublicPayment }) {
  const service = SERVICES[payment.service_type];
  return (
    <li className="flex items-center gap-3 px-4 py-3.5 sm:px-5">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-confirmed/10 text-confirmed" title={service.label}>
        <service.icon className="h-4 w-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-ink">{payment.contractor_name}</p>
        <p className="text-xs text-silent">
          {formatDay(payment.paid_at)} · {service.label} · {payment.jobs_confirmed} of {payment.jobs} confirmed
        </p>
      </div>
      <p className="shrink-0 text-right text-sm tabular-nums text-silent">
        <span className="font-semibold text-ink">{formatEURRound(payment.paid_amount)}</span> paid
        <br className="sm:hidden" /> of {formatEURRound(payment.amount)}
      </p>
    </li>
  );
}

export default function PublicPage() {
  // null = the current month; otherwise a month picked with the switcher.
  const [picked, setPicked] = useState<string | null>(null);
  // The clock is read with each fetch, not during render, so the page shell stays static and loads fast.
  const { data, error } = usePolling(`public-${picked ?? "now"}`, async () => {
    const month = picked ?? currentMonth();
    return { month, summary: await api.getPublicSummary(month) };
  });

  const summary = data?.summary;
  // The switcher only moves between months that have published payments.
  const months = summary?.months ?? [];
  const previous = data ? months.filter((m) => m < data.month).pop() : undefined;
  const next = data ? months.find((m) => m > data.month) : undefined;
  const empty = summary !== undefined && summary.payments.length === 0;
  const confirmedShare =
    summary && summary.invoiced_amount > 0
      ? `${Math.round((summary.verified_amount / summary.invoiced_amount) * 100)}%`
      : "–";

  return (
    <>
      <SiteHeader role="public" />
      <div className="flex-1 bg-limestone">
      <header className="border-b border-ink/10 bg-paper">
        <div className="mx-auto w-full max-w-3xl px-4 py-5 sm:px-6 sm:py-7">
          <p className="flex flex-wrap items-center gap-x-2 text-sm text-ink/70">
            <span className="font-semibold text-ink">Nicosia Municipality</span>
            <span aria-hidden>·</span>
            <span className="inline-flex items-center gap-1">
              powered by <ShieldCheck className="h-3.5 w-3.5 text-confirmed" aria-hidden />
              <span className="font-semibold text-ink">Apodeixi</span>
            </span>
          </p>
          <h1 className="mt-3 text-xl font-semibold tracking-tight text-ink sm:text-3xl">
            Where the city&apos;s money goes
          </h1>
          <p className="mt-2 text-base text-ink">
            Nicosia pays contractors only for work confirmed by city sensors.
          </p>

          <div className="mt-5 inline-flex items-center gap-1 rounded-full border border-ink/10 bg-paper p-1">
            <button
              type="button"
              onClick={() => previous && setPicked(previous)}
              disabled={!previous}
              aria-label="Previous month"
              className="flex h-9 w-9 items-center justify-center rounded-full text-ink hover:bg-limestone"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden />
            </button>
            <span className="min-w-36 px-2 text-center text-sm font-semibold text-ink" aria-live="polite">
              {data ? formatMonth(data.month) : "…"}
            </span>
            <button
              type="button"
              onClick={() => next && setPicked(next)}
              disabled={!next}
              aria-label="Next month"
              className="flex h-9 w-9 items-center justify-center rounded-full text-ink hover:bg-limestone disabled:text-silent/60 disabled:hover:bg-transparent"
            >
              <ChevronRight className="h-5 w-5" aria-hidden />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-3xl gap-8 px-4 py-6 sm:px-6 sm:py-8">
        {error && !summary && (
          <p role="alert" className="rounded-xl border border-ink/10 bg-paper px-4 py-3 text-sm text-ink">
            The figures could not be loaded. Please try again in a moment.
          </p>
        )}

        {!summary && !error && (
          <p role="status" className="py-16 text-center text-sm text-silent">
            Loading…
          </p>
        )}

        {summary && empty && data && (
          <p className="text-base text-ink">No payments published for {formatMonth(data.month)}.</p>
        )}

        {summary && !empty && (
          <>
            <section aria-label="Totals for the month" className="grid gap-3 sm:grid-cols-3">
              <BigNumber label="Paid to contractors" value={formatEURRound(summary.paid_amount)} tone="text-ink" />
              <BigNumber
                label="Confirmed by sensors"
                value={confirmedShare}
                tone="text-confirmed"
                hint={`of ${formatEURRound(summary.invoiced_amount)} invoiced`}
              />
              <BigNumber
                label="Not paid"
                value={formatEURRound(summary.not_paid_amount)}
                tone="text-silent"
                hint="Work not confirmed by sensors"
              />
            </section>

            <section>
              <h2 className="text-base font-semibold text-ink">By service</h2>
              <ul className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {summary.services.map((total) => (
                  <ServiceTile key={total.service_type} total={total} />
                ))}
              </ul>
            </section>

            <section>
              <h2 className="text-base font-semibold text-ink">Recent payments</h2>
              {summary.payments.length === 0 ? (
                <p className="mt-3 rounded-xl border border-ink/10 bg-paper px-4 py-6 text-center text-sm text-silent">
                  No payments published for this month yet.
                </p>
              ) : (
                <ul className="mt-3 divide-y divide-ink/10 overflow-hidden rounded-xl border border-ink/10 bg-paper">
                  {summary.payments.map((payment) => (
                    <PaymentRow key={payment.invoice_id} payment={payment} />
                  ))}
                </ul>
              )}
            </section>
          </>
        )}

        <section>
          <h2 className="text-base font-semibold text-ink">How it works</h2>
          <ol className="mt-3 grid gap-3 sm:grid-cols-3">
            {STEPS.map((step, i) => (
              <li key={step.title} className="rounded-xl border border-ink/10 bg-paper p-4">
                <div className="flex items-center gap-2">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-confirmed/10 text-confirmed">
                    <step.icon className="h-4 w-4" aria-hidden />
                  </span>
                  <span className="text-xs font-semibold text-silent">Step {i + 1}</span>
                </div>
                <p className="mt-3 text-sm font-semibold text-ink">{step.title}</p>
                <p className="mt-1 text-sm text-ink/70">{step.text}</p>
              </li>
            ))}
          </ol>
        </section>

        <p className="text-center text-xs text-silent">Demo page. All figures are illustrative.</p>
      </main>
      </div>
    </>
  );
}
