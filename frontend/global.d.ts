import type en from "./messages/en.json";
import type { Locale } from "./i18n/routing";

declare module "next-intl" {
  interface AppConfig {
    Locale: Locale;
    /** English is the reference: every translation key is checked against it. */
    Messages: typeof en;
  }
}
