"use client";

import { Banknote, ChevronLeft, ChevronRight, FileText, Radio, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { DeviceGlyph, type DeviceStatus } from "@/components/DeviceGlyph";
import { CityMap } from "@/components/public/CityMap";
import { SERVICE_ICONS } from "@/components/services";
import { Link } from "@/i18n/navigation";
import { api } from "@/lib/api";
import type { ApiError } from "@/lib/api/errors";
import type { CityServiceStatus, PublicPayment, PublicServiceTotal, PublicSummary } from "@/lib/api/types";
import { sensorsInUse } from "@/lib/cityStatus";
import { DEMO_MODE } from "@/lib/config";
import { currentMonth } from "@/lib/format";
import { useFormat } from "@/lib/useFormat";
import { usePolling } from "@/lib/usePolling";

const STEPS: { icon: LucideIcon; key: "step1" | "step2" | "step3" }[] = [
  { icon: FileText, key: "step1" },
  { icon: Radio, key: "step2" },
  { icon: Banknote, key: "step3" },
];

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
  const t = useTranslations("public");
  const ts = useTranslations("services");
  const type = status.service_type;
  // "214 on last night, 3 dark, 23 silent": zero counts are left out.
  const parts = [t(`status.${type}.active`, { count: status.active })];
  if (status.faulty > 0) parts.push(t(`status.${type}.faulty`, { count: status.faulty }));
  if (status.silent > 0) parts.push(t("silent", { count: status.silent }));
  const caption = parts.join(", ");
  const devices = ts(`${type}.devices`);
  return (
    <div>
      <h2 className="text-sm font-semibold text-paper">
        {devices} <span className="ml-1 text-xl font-extrabold">{status.total}</span>
      </h2>
      <div
        role="img"
        aria-label={t("gridLabel", { devices, total: status.total, caption })}
        className="mt-2 flex flex-wrap gap-1.5"
      >
        {deviceStatuses(status).map((state, i) => (
          <DeviceGlyph key={i} service={type} status={state} size={10} />
        ))}
      </div>
      <p className="mt-2 text-xs text-paper/75">{caption}</p>
    </div>
  );
}

/** Key for the hero: one shape per service, and what the fill means. */
function CityLegend({ services }: { services: CityServiceStatus[] }) {
  const t = useTranslations("public");
  const ts = useTranslations("services");
  return (
    <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-paper/15 pt-4 text-xs text-paper/80">
      {services.map((status) => (
        <span key={status.service_type} className="flex items-center gap-2">
          <DeviceGlyph service={status.service_type} status="working" size={10} />
          {ts(`${status.service_type}.devices`)}
        </span>
      ))}
      <span>{t("legend")}</span>
    </div>
  );
}

/** The device counts of the city platform, and how long ago they were read from it. */
interface CityReading {
  services: CityServiceStatus[];
  /** "8 min ago", already worded. Null when the platform does not say when it was read. */
  ago: string | null;
}

/**
 * Hero, on the night colour. The heading and the explanation are always there; with the
 * figures come the sensor count, where the figures come from and how fresh they are, and
 * every connected device of the four services as a glyph.
 */
function CityStatus({ reading }: { reading: CityReading | null }) {
  const t = useTranslations("public");
  const services = reading?.services;
  return (
    <section className="bg-night text-paper">
      <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-8 lg:py-10">
        <h1 className="text-3xl font-extrabold tracking-tight lg:text-5xl">
          {services ? t("headline", { count: sensorsInUse(services) }) : t("headlineNoCount")}
        </h1>
        <p className="mt-3 text-base text-paper/80">{t("subline")}</p>
        {reading?.ago && (
          <p className="mt-2 flex items-center gap-2 text-sm text-paper/80">
            <span className="h-2 w-2 shrink-0 rounded-full bg-confirmed ring-2 ring-confirmed/40" aria-hidden />
            {t("live", { ago: reading.ago })}
          </p>
        )}
        {services && (
          <>
            {/* Column widths follow the device counts, so the glyphs are equally dense in every grid. */}
            <div className="mt-7 grid gap-x-8 gap-y-7 sm:grid-cols-2 lg:grid-cols-[40fr_26fr_17fr_17fr]">
              {services.map((status) => (
                <ServiceGrid key={status.service_type} status={status} />
              ))}
            </div>
            <CityLegend services={services} />
            <CityMap />
          </>
        )}
      </div>
    </section>
  );
}

function ServiceRow({ total }: { total: PublicServiceTotal }) {
  const t = useTranslations("public");
  const ts = useTranslations("services");
  const f = useFormat();
  const Icon = SERVICE_ICONS[total.service_type];
  // A service with nothing paid in the month, whether or not the source counts jobs.
  const empty = total.paid_amount <= 0;
  return (
    <li className="flex items-center gap-3 px-4 py-3 sm:px-5">
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-md ${empty ? "bg-limestone text-silent" : "bg-night text-paper"}`}>
        <Icon className="h-4 w-4" aria-hidden />
      </span>
      {/* Never narrower than its longest word ("απορριμμάτων"): the amounts wrap instead. */}
      <span className={`flex-1 text-sm font-semibold ${empty ? "text-muted" : "text-ink"}`}>
        {ts(`${total.service_type}.label`)}
      </span>
      {empty ? (
        <span className="text-sm text-muted">{t("noPayments")}</span>
      ) : (
        <span className="min-w-0 text-right text-sm text-muted">
          {t.rich("servicePaid", {
            amount: f.eurRound(total.paid_amount),
            strong: (chunks) => <span className="text-base font-extrabold text-ink">{chunks}</span>,
          })}
          {total.jobs !== null && total.jobs_confirmed !== null && (
            <span className="block text-xs">
              {t.rich("jobsConfirmed", {
                confirmed: total.jobs_confirmed,
                total: total.jobs,
                green: (chunks) => <span className="font-semibold text-confirmed">{chunks}</span>,
              })}
            </span>
          )}
        </span>
      )}
    </li>
  );
}

function PaymentRow({ payment }: { payment: PublicPayment }) {
  const t = useTranslations("public");
  const ts = useTranslations("services");
  const f = useFormat();
  const Icon = SERVICE_ICONS[payment.service_type];
  const service = ts(`${payment.service_type}.label`);
  return (
    <li className="flex items-center gap-3 px-4 py-3 sm:px-5">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-limestone text-ink" title={service}>
        <Icon className="h-4 w-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-ink">{payment.contractor_name}</p>
        <p className="text-xs text-muted">
          {payment.jobs !== null && payment.jobs_confirmed !== null
            ? t("paymentLine", { date: f.day(payment.paid_at), service, confirmed: payment.jobs_confirmed, total: payment.jobs })
            : t("paymentLineNoJobs", { date: f.day(payment.paid_at), service })}
        </p>
      </div>
      <p className="shrink-0 text-right text-sm text-muted">
        {t.rich("paymentPaid", {
          amount: f.eurRound(payment.paid_amount),
          strong: (chunks) => <span className="font-extrabold text-ink">{chunks}</span>,
        })}
        {payment.amount !== null && <span className="block text-xs">{t("paymentOf", { amount: f.eurRound(payment.amount) })}</span>}
      </p>
    </li>
  );
}

/** One arrow of the month switcher: a link to that month, or a greyed arrow when there is none. */
function MonthArrow({ month, label, children }: { month: string | undefined; label: string; children: ReactNode }) {
  const box = "flex h-9 w-9 items-center justify-center rounded-md";
  if (!month) {
    return (
      <span className={`${box} text-silent/50`} aria-hidden>
        {children}
      </span>
    );
  }
  return (
    <Link href={{ pathname: "/public", query: { month } }} scroll={false} aria-label={label} className={`${box} text-ink hover:bg-limestone`}>
      {children}
    </Link>
  );
}

/** The month shown and its figures, as loaded. Null while nothing has arrived yet. */
export interface PublicData {
  month: string;
  summary: PublicSummary;
  /** When the figures arrived (ms UTC), so "updated 8 min ago" needs no clock in render. */
  fetchedAt: number;
}

/**
 * The public page, drawn from whatever is known. Without figures (still loading, or the
 * server does not answer) the heading, the explanation and "How it works" are still
 * there, with a line that says where the figures are.
 */
export function PublicContent({ data, error }: { data: PublicData | null; error: ApiError | null }) {
  const t = useTranslations("public");
  const tc = useTranslations("common");
  const f = useFormat();
  const summary = data?.summary;
  // The switcher only moves between months that have published payments.
  const months = summary?.months ?? [];
  const previous = data ? months.filter((m) => m < data.month).pop() : undefined;
  const next = data ? months.find((m) => m > data.month) : undefined;
  const empty = summary !== undefined && summary.payments.length === 0;

  return (
    <main className="flex-1">
      {/* Without a count per service there is no grid to draw: the heading stands alone. */}
      <CityStatus
        reading={
          data && data.summary.city_status.length > 0
            ? {
                services: data.summary.city_status,
                ago: data.summary.city_checked_at === null ? null : f.ago(data.summary.city_checked_at, data.fetchedAt),
              }
            : null
        }
      />

      <div className="mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)] gap-7 px-4 py-7 sm:px-8">
        <section>
          {data && (
            <nav aria-label={t("monthSwitcher")} className="inline-flex items-center gap-1 rounded-md border border-ink/10 bg-paper p-0.5">
              <MonthArrow month={previous} label={t("previousMonth")}>
                <ChevronLeft className="h-5 w-5" aria-hidden />
              </MonthArrow>
              <span className="min-w-36 px-2 text-center text-sm font-semibold text-ink" aria-live="polite">
                {f.month(data.month)}
              </span>
              <MonthArrow month={next} label={t("nextMonth")}>
                <ChevronRight className="h-5 w-5" aria-hidden />
              </MonthArrow>
            </nav>
          )}

          {!summary && error && (
            <p role="status" className="rounded-md border border-ink/15 bg-paper px-4 py-3 text-base font-semibold text-ink">
              {t("unavailable")}
            </p>
          )}
          {!summary && !error && (
            <p role="status" className="text-base text-muted">
              {tc("loading")}
            </p>
          )}
          {summary && empty && data && <p className="mt-4 text-base text-ink">{t("empty", { month: f.month(data.month) })}</p>}
          {summary && !empty && data && (
            <p className="mt-4 text-xl font-semibold text-ink sm:text-3xl sm:leading-10">
              {t.rich("paid", {
                month: f.monthName(data.month),
                amount: f.eurRound(summary.paid_amount),
                green: (chunks) => <span className="font-extrabold text-confirmed">{chunks}</span>,
              })}{" "}
              {summary.not_confirmed_amount > 0
                ? t.rich("notPaid", {
                    amount: f.eurRound(summary.not_confirmed_amount),
                    strong: (chunks) => <span className="font-extrabold">{chunks}</span>,
                  })
                : t("allConfirmed")}
              {/* A different reason, said separately: the sensors confirmed it, the officer did not approve it. */}
              {summary.not_approved_amount > 0 && (
                <>
                  {" "}
                  {t.rich("notApproved", {
                    amount: f.eurRound(summary.not_approved_amount),
                    strong: (chunks) => <span className="font-extrabold">{chunks}</span>,
                  })}
                </>
              )}
            </p>
          )}
        </section>

        {summary && !empty && (
          <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-7 lg:grid-cols-2">
            <section>
              <h2 className="text-base font-semibold text-ink">{t("byService")}</h2>
              <ul className="mt-2 divide-y divide-ink/10 rounded-xl bg-paper">
                {summary.services.map((total) => (
                  <ServiceRow key={total.service_type} total={total} />
                ))}
              </ul>
            </section>

            <section>
              <h2 className="text-base font-semibold text-ink">{t("recentPayments")}</h2>
              <ul className="mt-2 divide-y divide-ink/10 rounded-xl bg-paper">
                {summary.payments.map((payment) => (
                  <PaymentRow key={payment.invoice_id} payment={payment} />
                ))}
              </ul>
            </section>
          </div>
        )}

        <section>
          <h2 className="text-base font-semibold text-ink">{t("howItWorks")}</h2>
          <ol className="mt-2 grid gap-x-6 gap-y-4 sm:grid-cols-3">
            {STEPS.map((step, i) => (
              <li key={step.key} className="flex gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-night text-paper">
                  <step.icon className="h-4 w-4" aria-hidden />
                </span>
                <div>
                  <p className="text-sm font-semibold text-ink">
                    {t("stepNumber", { number: i + 1, title: t(`${step.key}Title`) })}
                  </p>
                  <p className="text-sm text-muted">{t(`${step.key}Text`)}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {DEMO_MODE && <p className="text-xs text-muted">{tc("demoBuild")}</p>}
      </div>
    </main>
  );
}

/** A month in the address: YYYY-MM. Anything else is ignored. */
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * The public page with live figures. The month is part of the address
 * (/public?month=2026-11), so a month can be linked and the back button works; without
 * it the page shows the current month.
 */
export function PublicLive() {
  const requested = useSearchParams().get("month");
  const picked = requested !== null && MONTH.test(requested) ? requested : null;
  // The clock is read with each fetch, not during render, so the page shell stays static and loads fast.
  const { data, error } = usePolling(`public-${picked ?? "now"}`, async () => {
    const month = picked ?? currentMonth();
    const summary = await api.getPublicSummary(month);
    return { month, summary, fetchedAt: Date.now() };
  });
  return <PublicContent data={data} error={error} />;
}
