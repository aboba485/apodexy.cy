import { locale as rootLocale } from "next/root-params";
import { getRequestConfig } from "next-intl/server";
import el from "../messages/el.json";
import en from "../messages/en.json";
import { DEFAULT_LOCALE, isLocale, type Locale } from "./routing";

/**
 * Every language must have every message: the type makes a missing Greek key a build error.
 * Extra keys (such as the review note in el.json) are allowed.
 */
const MESSAGES: Record<Locale, typeof en> = { en, el };

export default getRequestConfig(async () => {
  const requested = await rootLocale();
  const locale = isLocale(requested) ? requested : DEFAULT_LOCALE;
  return { locale, messages: MESSAGES[locale], timeZone: "Europe/Nicosia" };
});
