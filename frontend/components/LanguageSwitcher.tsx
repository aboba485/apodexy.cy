"use client";

import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "@/i18n/navigation";
import { LOCALE_COOKIE, LOCALE_COOKIE_MAX_AGE, LOCALE_NAMES, LOCALES, type Locale } from "@/i18n/routing";

/** Remembers the language so unprefixed links (/, /public) open in it next time. */
function rememberLocale(locale: Locale) {
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=${LOCALE_COOKIE_MAX_AGE}; samesite=lax`;
}

/** The current path without its language prefix, read when the user clicks (not during render). */
function currentPath(): { pathname: string; query: Record<string, string> } {
  const prefix = new RegExp(`^/(${LOCALES.join("|")})(?=/|$)`);
  const pathname = window.location.pathname.replace(prefix, "") || "/";
  return { pathname, query: Object.fromEntries(new URLSearchParams(window.location.search)) };
}

/** EN | ΕΛ. Switching keeps the current page and its query, and remembers the choice in a cookie. */
export function LanguageSwitcher({ tone = "night" }: { tone?: "night" | "paper" }) {
  const t = useTranslations("header");
  const current = useLocale();
  const router = useRouter();

  function choose(locale: Locale) {
    rememberLocale(locale);
    if (locale !== current) router.replace(currentPath(), { locale, scroll: false });
  }

  const idle = tone === "night" ? "text-paper/70 hover:text-paper" : "text-ink/60 hover:text-ink";
  const active = tone === "night" ? "text-paper" : "text-ink";
  return (
    <nav aria-label={t("language")} className="flex shrink-0 items-center text-sm font-semibold">
      {LOCALES.map((locale, i) => (
        <span key={locale} className="flex items-center">
          {i > 0 && (
            <span className={`px-0.5 ${tone === "night" ? "text-paper/30" : "text-ink/25"}`} aria-hidden>
              |
            </span>
          )}
          <button
            type="button"
            lang={locale}
            onClick={() => choose(locale)}
            aria-current={locale === current ? "true" : undefined}
            aria-label={LOCALE_NAMES[locale].long}
            className={`rounded-md px-1 py-0.5 ${locale === current ? active : idle}`}
          >
            {LOCALE_NAMES[locale].short}
          </button>
        </span>
      ))}
    </nav>
  );
}
