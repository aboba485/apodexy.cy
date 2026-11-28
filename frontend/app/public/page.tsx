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
  Trash2,
} from "lucide-react";
import { useState, type ComponentType } from "react";
import { SiteHeader } from "@/components/AppShell";
import { Dot } from "@/components/Dots";
import { api } from "@/lib/api";
import type { NightState, PublicPayment, PublicServiceTotal, ServiceType, StreetLightCount } from "@/lib/api/types";
import { currentMonth, formatDay, formatEURRound, formatMonth, formatMonthName, plural } from "@/lib/format";
import { usePolling } from "@/lib/usePolling";

type Icon = ComponentType<{ className?: string; "aria-hidden"?: boolean }>;

const SERVICES: Record<ServiceType, { label: string; icon: Icon }> = {
  lighting: { label: "Street lights", icon: Lightbulb },
  waste: { label: "Waste collection", icon: Trash2 },
  camera: { label: "Cameras", icon: Cctv },
  info_screen: { label: "Info screens", icon: MonitorPlay },
};

const STEPS: { icon: Icon; title: string; text: string }[] = [
  { icon: FileText, title: "Contractor sends invoice", text: "Each job names the street light, bin or screen it was done on." },
  { icon: Radio, title: "City sensors check the work", text: "Was the lamp lit at night? Was the bin emptied?" },
  { icon: Banknote, title: "City pays only what's confirmed", text: "Work the sensors cannot confirm is not paid." },
];

/** One dot per connected street light, in a fixed pseudo-random order (same on every load). */
function cityLights(count: StreetLightCount): NightState[] {
  const dots: NightState[] = [
    ...Array<NightState>(count.lit).fill("lit"),
    ...Array<NightState>(count.dark).fill("dark"),
    ...Array<NightState>(count.silent).fill("no_data"),
  ];
  let seed = 20261128;
  for (let i = dots.length - 1; i > 0; i--) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    const j = seed % (i + 1);
    [dots[i], dots[j]] = [dots[j], dots[i]];
  }
  return dots;
}

/** Hero: the city-lights grid on the night colour. */
function CityLights({ count }: { count: StreetLightCount }) {
  return (
    <section className="bg-night text-paper">
      <div className="mx-auto grid w-full max-w-6xl items-center gap-x-10 gap-y-6 px-4 py-8 sm:px-8 lg:grid-cols-[5fr_7fr] lg:py-10">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight lg:text-5xl">
            Last night, {count.lit} of Nicosia&apos;s {count.connected} connected street lights were on.
          </h1>
          <p className="mt-3 text-base text-paper/80">Nicosia pays contractors only for work confirmed by city sensors.</p>
        </div>
        <div>
          <div
            role="img"
            aria-label={`${count.lit} street lights lit, ${count.dark} dark, ${count.silent} sent no data`}
            className="grid grid-cols-[repeat(20,minmax(0,1fr))] gap-y-2 sm:grid-cols-[repeat(30,minmax(0,1fr))]"
          >
            {cityLights(count).map((state, i) => (
              <span key={i} className="flex justify-center">
                <Dot state={state} size={9} />
              </span>
            ))}
          </div>
          <p className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-paper/80">
            <span className="flex items-center gap-2">
              <Dot state="lit" size={9} /> {count.lit} lit
            </span>
            <span className="flex items-center gap-2">
              <Dot state="dark" size={9} /> {count.dark} dark
            </span>
            <span className="flex items-center gap-2">
              <Dot state="no_data" size={9} /> {count.silent} sent no data
            </span>
          </p>
        </div>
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
      <CityLights count={summary?.street_lights ?? { connected: 240, lit: 214, dark: 3, silent: 23 }} />

      <main className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-[minmax(0,1fr)] gap-7 px-4 py-7 sm:px-8">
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
      </main>
    </>
  );
}
