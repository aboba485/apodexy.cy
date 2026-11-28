import { defineRouting } from "next-intl/routing";

/** Languages of the app. The first one is the default. */
export const LOCALES = ["en", "el"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

/** Cookie that remembers the language the user picked. Read by the proxy for unprefixed paths. */
export const LOCALE_COOKIE = "NEXT_LOCALE";
export const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/** Each language in its own words, for the language switcher. */
export const LOCALE_NAMES: Record<Locale, { short: string; long: string }> = {
  en: { short: "EN", long: "English" },
  el: { short: "ΕΛ", long: "Ελληνικά" },
};

export const routing = defineRouting({
  locales: LOCALES,
  defaultLocale: DEFAULT_LOCALE,
  // Every path carries its language: /en/public, /el/officer/invoices.
  localePrefix: "always",
  // The proxy decides the language of an unprefixed path; next-intl does not negotiate it.
  localeDetection: false,
  localeCookie: false,
});

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}
