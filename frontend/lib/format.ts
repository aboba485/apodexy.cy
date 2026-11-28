/**
 * Formatting. All dates are shown in Nicosia time, in the reader's language:
 * English "13 Nov", "€680.00"; Greek "13 Νοε", "680,00 €".
 * Components never format dates or amounts themselves: they call useFormat().
 */

import type { Locale } from "@/i18n/routing";
import { cents, toEuros, type Cents } from "./money";

const TIME_ZONE = "Europe/Nicosia";

/** Intl locales per app language: dates follow British English, amounts Irish English (euro first). */
const INTL: Record<Locale, { dates: string; money: string }> = {
  en: { dates: "en-GB", money: "en-IE" },
  el: { dates: "el-GR", money: "el-GR" },
};

type DateInput = string | number;

function toDate(value: DateInput): Date {
  // A bare YYYY-MM-DD is a calendar date: pin it to noon UTC so it never shifts a day.
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(`${value}T12:00:00Z`);
  }
  return new Date(value);
}

function partsOf(fmt: Intl.DateTimeFormat, value: DateInput): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of fmt.formatToParts(toDate(value))) out[part.type] = part.value;
  return out;
}

export interface Format {
  /** €680.00 (officer and contractor screens). */
  eur(amount: Cents): string;
  /** €680 (public page). */
  eurRound(amount: Cents): string;
  /** €680 or €639.20: cents only when there are any. For headlines and button labels. */
  eurShort(amount: Cents): string;
  /** 95% */
  percent(rate: number): string;
  /** Day and month as separate parts, for labels that stack them ("20" over "Nov"). */
  dayAndMonth(value: DateInput): { day: string; month: string };
  /** 20 Nov */
  day(value: DateInput): string;
  /** 20 Nov 2026 */
  date(value: DateInput): string;
  /** 21 Nov, 03:00 */
  dayTime(value: DateInput): string;
  /** 20 Nov 2026, 14:05 */
  dateTime(value: DateInput): string;
  /** 1–20 Nov 2026, or 15 Oct – 2 Nov 2026 across months. */
  period(start: string, end: string): string;
  /** "2026-11" -> "November 2026" */
  month(month: string): string;
  /** "2026-11" -> "November" (Greek in the nominative, "Νοέμβριος", as it stands next to a year). */
  monthName(month: string): string;
  /** An amount as typed in an input: "680.00" in English, "680,00" in Greek, no grouping. */
  amountInput(amount: Cents): string;
  /** True where the euro sign follows the amount ("680,00 €"): an amount input shows it on that side. */
  euroAfter: boolean;
  /** How long ago, against a clock reading `now` (ms UTC): "2 min ago", then the date after a day. */
  ago(value: DateInput, now: number): string;
}

function createFormat(locale: Locale): Format {
  const { dates, money } = INTL[locale];
  const eurFull = new Intl.NumberFormat(money, {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const eurWhole = new Intl.NumberFormat(money, {
    style: "currency",
    currency: "EUR",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
  const percent = new Intl.NumberFormat(dates, { style: "percent", maximumFractionDigits: 0 });
  const dayMonth = new Intl.DateTimeFormat(dates, { timeZone: TIME_ZONE, day: "numeric", month: "short" });
  const dayMonthYear = new Intl.DateTimeFormat(dates, {
    timeZone: TIME_ZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const withTime = new Intl.DateTimeFormat(dates, {
    timeZone: TIME_ZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const monthYear = new Intl.DateTimeFormat(dates, { month: "long", year: "numeric", timeZone: "UTC" });
  const plain = new Intl.NumberFormat(dates, { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
  const relative = new Intl.RelativeTimeFormat(dates, { numeric: "auto", style: "short" });
  const midMonth = (month: string) => new Date(`${month}-15T12:00:00Z`);

  const format: Format = {
    eur: (amount) => eurFull.format(toEuros(amount)),
    eurRound: (amount) => eurWhole.format(toEuros(amount)),
    eurShort: (amount) => (amount % 100 === 0 ? eurWhole : eurFull).format(toEuros(amount)),
    percent: (rate) => percent.format(rate),
    dayAndMonth(value) {
      const p = partsOf(dayMonth, value);
      return { day: p.day, month: p.month };
    },
    day(value) {
      const p = partsOf(dayMonth, value);
      return `${p.day} ${p.month}`;
    },
    date(value) {
      const p = partsOf(dayMonthYear, value);
      return `${p.day} ${p.month} ${p.year}`;
    },
    dayTime(value) {
      const p = partsOf(withTime, value);
      return `${p.day} ${p.month}, ${p.hour}:${p.minute}`;
    },
    dateTime(value) {
      const p = partsOf(withTime, value);
      return `${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute}`;
    },
    period(start, end) {
      const a = partsOf(dayMonthYear, start);
      const b = partsOf(dayMonthYear, end);
      if (a.year === b.year && a.month === b.month) return `${a.day}–${b.day} ${b.month} ${b.year}`;
      if (a.year === b.year) return `${a.day} ${a.month} – ${b.day} ${b.month} ${b.year}`;
      return `${a.day} ${a.month} ${a.year} – ${b.day} ${b.month} ${b.year}`;
    },
    month: (month) => monthYear.format(midMonth(month)),
    // A month name alone is genitive in Greek ("Νοεμβρίου"); next to a year it is nominative.
    monthName: (month) => partsOf(monthYear, midMonth(month).getTime()).month,
    amountInput: (amount) => plain.format(toEuros(amount)),
    euroAfter: eurFull.formatToParts(1).findIndex((part) => part.type === "currency") > 0,
    ago(value, now) {
      const minutes = Math.max(0, Math.floor((now - toDate(value).getTime()) / 60_000));
      if (minutes < 60) return relative.format(-minutes, "minute");
      const hours = Math.floor(minutes / 60);
      return hours < 24 ? relative.format(-hours, "hour") : format.date(value);
    },
  };
  return format;
}

const cache = new Map<Locale, Format>();

/** The formatter for a language. Built once per language. */
export function formatFor(locale: Locale): Format {
  let format = cache.get(locale);
  if (!format) {
    format = createFormat(locale);
    cache.set(locale, format);
  }
  return format;
}

/**
 * Reads an amount typed in either convention: "680.00", "680,00", "1,234.50" or "1.234,50",
 * with or without a euro sign. The last separator followed by one or two digits is the
 * decimal point. Works on digits, never on floats. Null when unreadable.
 */
export function parseAmount(text: string): Cents | null {
  const s = text.trim().replace(/[\s\u00a0€]/g, "");
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const last = Math.max(s.lastIndexOf(","), s.lastIndexOf("."));
  const decimals = last < 0 ? 0 : s.length - last - 1;
  const fractional = last >= 0 && decimals > 0 && decimals <= 2;
  const whole = (fractional ? s.slice(0, last) : s).replace(/[.,]/g, "");
  const fraction = fractional ? s.slice(last + 1).padEnd(2, "0") : "00";
  if (whole === "") return null;
  return cents(Number(whole) * 100 + Number(fraction));
}

// ---------------------------------------------------------------- calendar helpers (no language)

const ymdParts = new Intl.DateTimeFormat("en-GB", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Calendar date in Nicosia as YYYY-MM-DD. */
export function toYmd(value: DateInput): string {
  const p = partsOf(ymdParts, value);
  return `${p.year}-${p.month}-${p.day}`;
}

/** The calendar day `delta` days after `day` (YYYY-MM-DD). */
export function addDays(day: string, delta: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

/** Current month as YYYY-MM (Nicosia time). */
export function currentMonth(now: Date = new Date()): string {
  return toYmd(now.getTime()).slice(0, 7);
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
