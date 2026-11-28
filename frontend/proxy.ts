import { NextResponse, type NextRequest } from "next/server";
import { DEFAULT_LOCALE, LOCALE_COOKIE, LOCALES, isLocale } from "./i18n/routing";

/**
 * Every page lives under its language: /en/... or /el/... An unprefixed path
 * (/, /public, /officer/invoices) is sent to the language the user picked last
 * (cookie), or to English. The browser's language is not used.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const prefixed = LOCALES.some((locale) => pathname === `/${locale}` || pathname.startsWith(`/${locale}/`));
  if (prefixed) return NextResponse.next();

  const saved = request.cookies.get(LOCALE_COOKIE)?.value;
  const locale = isLocale(saved) ? saved : DEFAULT_LOCALE;
  const url = request.nextUrl.clone();
  url.pathname = `/${locale}${pathname === "/" ? "" : pathname}`;
  return NextResponse.redirect(url);
}

export const config = {
  // Pages only: not Next internals and not files such as favicon.ico.
  matcher: ["/((?!_next|.*\\..*).*)"],
};
