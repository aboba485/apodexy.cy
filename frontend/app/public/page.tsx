"use client";

import { Banknote, ChevronLeft, ChevronRight, FileText, Radio, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import { DeviceGlyph, type DeviceStatus } from "@/components/DeviceGlyph";
import { CITY_WORDS, SERVICES } from "@/components/services";
import { api } from "@/lib/api";
import type { CityServiceStatus, PublicPayment, PublicServiceTotal } from "@/lib/api/types";
import { sensorsInUse } from "@/lib/cityStatus";
import { currentMonth, formatDay, formatEURRound, formatMonth, formatMonthName, plural } from "@/lib/format";
import { usePolling } from "@/lib/usePolling";

const STEPS: { icon: LucideIcon; title: string; text: string }[] = [
  {
    icon: FileText,
    title: "Contractor sends invoice",
    text: "Each job names the device it was done on: a street light, a bin, a camera or an info screen.",
  },
  {
    icon: Radio,
    title: "City sensors check the work",
    text: "Was the lamp lit at night? Was the bin emptied? Was the camera online? Was the screen working?",
  },
  { icon: Banknote, title: "City pays only what's confirmed", text: "Work the sensors cannot confirm is not paid." },
];

/** "214 on last night, 3 dark, 23 silent": zero counts are left out. */
function statusCaption(status: CityServiceStatus): string {
  const words = CITY_WORDS[status.service_type];
  const parts = [`${status.active} ${words.working}`];
  if (status.faulty > 0) parts.push(`${status.faulty} ${words.notWorking}`);
  if (status.silent > 0) parts.push(`${status.silent} silent`);
  return parts.join(", ");
}

/** One status per device, in a fixed pseudo-random order (same on every load). */
function deviceStatuses(status: CityServiceStatus): DeviceStatus[] {
  const dots: DeviceStatus[] = [
    ...Array<DeviceStatus>(status.active).fill("working"),
    ...Array<DeviceStatus>(status.faulty).fill("not_working"),
    ...Array<DeviceStatus>(status.silent).fill("no_data"),
  ];
  let seed = status.total * 7919 + status.active;
  for (let i = dots.length - 1; i > 0; i--) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const j = seed % (i + 1);
    [dots[i], dots[j]] = [dots[j], dots[i]];
  }
  return dots;
}

/** One service of the city: its device count, a glyph per device and what the glyphs say. */
function ServiceGrid({ status }: { status: CityServiceStatus }) {
  const caption = statusCaption(status);
  const { devices } = SERVICES[status.service_type];
  return (
    <div>
      <h2 className="flex items-baseline gap-2">
        <span className="text-sm font-semibold text-paper">{devices}</span>
        <span className="text-xl font-extrabold text-paper">{status.total}</span>
      </h2>
      <div
        role="img"
        aria-label={`${status.total} ${devices.toLowerCase()}: ${caption}`}
        className="mt-2 flex flex-wrap gap-1.5"
      >
        {deviceStatuses(status).map((state, i) => (
          <DeviceGlyph key={i} service={status.service_type} status={state} size={10} />
        ))}
      </div>
      <p className="mt-2 text-xs text-paper/75">{caption}</p>
    </div>
  );
}

/** Key for the hero: one shape per service, and what the fill means. */
function CityLegend({ services }: { services: CityServiceStatus[] }) {
  return (
    <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-paper/15 pt-4 text-xs text-paper/80">
      {services.map((status) => (
        <span key={status.service_type} className="flex items-center gap-2">
          <DeviceGlyph service={status.service_type} status="working" size={10} />
          {SERVICES[status.service_type].devices}
        </span>
      ))}
      <span>filled = working · outline = not working · dashed = no data</span>
    </div>
  );
}

/** Hero: every connected device of the four services as a glyph, on the night colour. */
function CityStatus({ services }: { services: CityServiceStatus[] }) {
  return (
    <section className="bg-night text-paper">
      <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-8 lg:py-10">
        <h1 className="text-3xl font-extrabold tracking-tight lg:text-5xl">
          {sensorsInUse(services)} city sensors check the work Nicosia pays for.
        </h1>
        <p className="mt-3 text-base text-paper/80">Nicosia pays contractors only for work these sensors confirm.</p>
        {/* Column widths follow the device counts, so the glyphs are equally dense in every grid. */}
        <div className="mt-7 grid gap-x-8 gap-y-7 sm:grid-cols-2 lg:grid-cols-[40fr_26fr_17fr_17fr]">
          {services.map((status) => (
            <ServiceGrid key={status.service_type} status={status} />
          ))}
        </div>
        <CityLegend services={services} />
      </div>
    </section>
  );
}

function ServiceRow({ total }: { total: PublicServiceTotal }) {
  const service = SERVICES[total.service_type];
  const empty = total.jobs === 0;
  return (
    <li className="flex items-center gap-3 px-4 py-3 sm:px-5">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md ${empty ? "bg-limestone text-silent" : "bg-night text-paper"}`}>
        <service.icon className="h-4 w-4" aria-hidden />
      </span>
      <span className={`min-w-0 flex-1 text-sm font-semibold ${empty ? "text-silent" : "text-ink"}`}>{service.label}</span>
      {empty ? (
        <span className="text-sm text-silent">No payments this month</span>
      ) : (
        <span className="text-right text-sm text-ink/70">
          <span className="text-base font-extrabold text-ink">{formatEURRound(total.paid_amount)}</span> paid
          <span className="block text-xs">
            <span className="font-semibold text-confirmed">{total.jobs_confirmed}</span> of {plural(total.jobs, "job")} confirmed
          </span>
        </span>
      )}
    </li>
  );
}

function PaymentRow({ payment }: { payment: PublicPayment }) {
  const service = SERVICES[payment.service_type];
  return (
    <li className="flex items-center gap-3 px-4 py-3 sm:px-5">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-limestone text-ink" title={service.label}>
        <service.icon className="h-4 w-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-ink">{payment.contractor_name}</p>
        <p className="text-xs text-ink/70">
          {formatDay(payment.paid_at)} · {service.label} · {payment.jobs_confirmed} of {payment.jobs} confirmed
        </p>
      </div>
      <p className="shrink-0 text-right text-sm text-ink/70">
        <span className="font-extrabold text-ink">{formatEURRound(payment.paid_amount)}</span> paid
        <span className="block text-xs">of {formatEURRound(payment.amount)}</span>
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
  const switchButton =
    "flex h-9 w-9 items-center justify-center rounded-md text-ink hover:bg-limestone disabled:text-silent/50 disabled:hover:bg-transparent";

  return (
    <>
      <SiteHeader role="public" />
      <main className="flex-1">
        {summary && <CityStatus services={summary.city_status} />}

        <div className="mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)] gap-7 px-4 py-7 sm:px-8">
          <section>
            <div className="inline-flex items-center gap-1 rounded-md border border-ink/10 bg-paper p-0.5">
              <button type="button" onClick={() => previous && setPicked(previous)} disabled={!previous} aria-label="Previous month" className={switchButton}>
                <ChevronLeft className="h-5 w-5" aria-hidden />
              </button>
              <span className="min-w-36 px-2 text-center text-sm font-semibold text-ink" aria-live="polite">
                {data ? formatMonth(data.month) : "…"}
              </span>
              <button type="button" onClick={() => next && setPicked(next)} disabled={!next} aria-label="Next month" className={switchButton}>
                <ChevronRight className="h-5 w-5" aria-hidden />
              </button>
            </div>

            {error && !summary && (
              <p role="alert" className="mt-4 text-base text-ink">
                The figures could not be loaded. Please try again in a moment.
              </p>
            )}
            {!summary && !error && (
              <p role="status" className="mt-4 text-base text-silent">
                Loading…
              </p>
            )}
            {summary && empty && data && (
              <p className="mt-4 text-base text-ink">No payments published for {formatMonth(data.month)}.</p>
            )}
            {summary && !empty && data && (
              <p className="mt-4 text-xl font-semibold text-ink sm:text-3xl sm:leading-10">
                In {formatMonthName(data.month)}, Nicosia paid{" "}
                <span className="font-extrabold text-confirmed">{formatEURRound(summary.paid_amount)}</span> to contractors.{" "}
                {summary.not_paid_amount > 0 ? (
                  <>
                    <span className="font-extrabold">{formatEURRound(summary.not_paid_amount)}</span> of claimed work
                    wasn&apos;t confirmed by sensors, so it wasn&apos;t paid.
                  </>
                ) : (
                  <>All the claimed work was confirmed by sensors.</>
                )}
              </p>
            )}
          </section>

          {summary && !empty && (
            <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-7 lg:grid-cols-2">
              <section>
                <h2 className="text-base font-semibold text-ink">By service</h2>
                <ul className="mt-2 divide-y divide-ink/10 rounded-xl bg-paper">
                  {summary.services.map((total) => (
                    <ServiceRow key={total.service_type} total={total} />
                  ))}
                </ul>
              </section>

              <section>
                <h2 className="text-base font-semibold text-ink">Recent payments</h2>
                <ul className="mt-2 divide-y divide-ink/10 rounded-xl bg-paper">
                  {summary.payments.map((payment) => (
                    <PaymentRow key={payment.invoice_id} payment={payment} />
                  ))}
                </ul>
              </section>
            </div>
          )}

          <section>
            <h2 className="text-base font-semibold text-ink">How it works</h2>
            <ol className="mt-2 grid gap-x-6 gap-y-4 sm:grid-cols-3">
              {STEPS.map((step, i) => (
                <li key={step.title} className="flex gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-night text-paper">
                    <step.icon className="h-4 w-4" aria-hidden />
                  </span>
                  <div>
                    <p className="text-sm font-semibold text-ink">
                      {i + 1}. {step.title}
                    </p>
                    <p className="text-sm text-ink/70">{step.text}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>

          <p className="text-xs text-silent">Demo build. All figures are illustrative.</p>
        </div>
      </main>
    </>
  );
}
