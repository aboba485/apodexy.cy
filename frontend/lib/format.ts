/** Formatting helpers. All dates are shown in Nicosia time. */

const TIME_ZONE = "Europe/Nicosia";

type DateInput = string | number;

function toDate(value: DateInput): Date {
  // A bare YYYY-MM-DD is a calendar date: pin it to noon UTC so it never shifts a day.
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(`${value}T12:00:00Z`);
  }
  return new Date(value);
}

const eurFull = new Intl.NumberFormat("en-IE", {
  style: "currency",
  currency: "EUR",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const eurRound = new Intl.NumberFormat("en-IE", {
  style: "currency",
  currency: "EUR",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

/** €680.00 (officer and contractor screens). */
export const formatEUR = (amount: number) => eurFull.format(amount);

/** €680 (public page). */
export const formatEURRound = (amount: number) => eurRound.format(amount);

/** €680 or €639.20: cents only when there are any. For headlines and button labels. */
export const formatEURShort = (amount: number) =>
  Number.isInteger(amount) ? eurRound.format(amount) : eurFull.format(amount);

function parts(value: DateInput, options: Intl.DateTimeFormatOptions): Record<string, string> {
  const out: Record<string, string> = {};
  const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, ...options });
  for (const part of fmt.formatToParts(toDate(value))) out[part.type] = part.value;
  return out;
}

/**
 * Day and month as separate parts, for labels that stack them ("20" over "Nov").
 * A date is never shown as a bare day number: use this or formatDay.
 */
export function dayAndMonth(value: DateInput): { day: string; month: string } {
  const p = parts(value, { day: "numeric", month: "short" });
  return { day: p.day, month: p.month };
}

/** 20 Nov */
export function formatDay(value: DateInput): string {
  const { day, month } = dayAndMonth(value);
  return `${day} ${month}`;
}

/** Calendar date in Nicosia as YYYY-MM-DD. */
export function toYmd(value: DateInput): string {
  const p = parts(value, { year: "numeric", month: "2-digit", day: "2-digit" });
  return `${p.year}-${p.month}-${p.day}`;
}

/** 20 Nov 2026 */
export function formatDate(value: DateInput): string {
  const p = parts(value, { day: "numeric", month: "short", year: "numeric" });
  return `${p.day} ${p.month} ${p.year}`;
}

/** 21 Nov, 03:00 */
export function formatDayTime(value: DateInput): string {
  const p = parts(value, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return `${p.day} ${p.month}, ${p.hour}:${p.minute}`;
}

/** 20 Nov 2026, 14:05 */
export function formatDateTime(value: DateInput): string {
  const p = parts(value, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return `${p.day} ${p.month} ${p.year}, ${p.hour}:${p.minute}`;
}

/** How long ago, against a clock reading `now` (ms UTC): "just now", "2 min ago", "3 h ago", then the date. */
export function formatAgo(value: DateInput, now: number): string {
  const minutes = Math.max(0, Math.floor((now - toDate(value).getTime()) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h ago` : formatDate(value);
}

/** 1–20 Nov 2026, or 15 Oct – 2 Nov 2026 across months. */
export function formatPeriod(start: string, end: string): string {
  const a = parts(start, { day: "numeric", month: "short", year: "numeric" });
  const b = parts(end, { day: "numeric", month: "short", year: "numeric" });
  if (a.year === b.year && a.month === b.month) return `${a.day}–${b.day} ${b.month} ${b.year}`;
  if (a.year === b.year) return `${a.day} ${a.month} – ${b.day} ${b.month} ${b.year}`;
  return `${a.day} ${a.month} ${a.year} – ${b.day} ${b.month} ${b.year}`;
}

/** "2026-11" -> "November 2026" */
export function formatMonth(month: string): string {
  const fmt = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  return fmt.format(new Date(`${month}-15T12:00:00Z`));
}

/** "2026-11" -> "November" */
export function formatMonthName(month: string): string {
  const fmt = new Intl.DateTimeFormat("en-GB", { month: "long", timeZone: "UTC" });
  return fmt.format(new Date(`${month}-15T12:00:00Z`));
}

/** The calendar day `delta` days after `day` (YYYY-MM-DD). */
export function addDays(day: string, delta: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
}

/** Current month as YYYY-MM (Nicosia time). */
export function currentMonth(now: Date = new Date()): string {
  const p = parts(now.getTime(), { year: "numeric", month: "2-digit" });
  return `${p.year}-${p.month}`;
}

export function shiftMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}
