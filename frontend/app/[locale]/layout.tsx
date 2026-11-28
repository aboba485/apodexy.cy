import type { Metadata } from "next";
import { IBM_Plex_Sans } from "next/font/google";
import { notFound } from "next/navigation";
import { locale as rootLocale } from "next/root-params";
import { NextIntlClientProvider } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { isLocale, LOCALES } from "@/i18n/routing";
import { SessionProvider } from "@/lib/session";
import "../globals.css";

/**
 * IBM Plex Sans covers Latin and Greek in one family, so Greek never falls back to a
 * system font. Its heaviest weight is 700: the extra-bold headlines use it.
 */
const uiSans = IBM_Plex_Sans({
  variable: "--font-ui-sans",
  subsets: ["latin", "greek"],
  weight: ["400", "600", "700"],
});

/** Every language is built ahead of time. */
export function generateStaticParams() {
  return LOCALES.map((locale) => ({ locale }));
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  // A page gives its own title (i18n/pageTitle.ts); the brand follows it.
  return { title: { default: t("title"), template: `%s · ${t("title")}` }, description: t("description") };
}

export default async function LocaleLayout({ children }: { children: ReactNode }) {
  const locale = await rootLocale();
  if (!isLocale(locale)) notFound();
  return (
    <html lang={locale} className={`${uiSans.variable} h-full antialiased`}>
      {/* Browser extensions add attributes to <body>; that must not count as a hydration error. */}
      <body className="flex min-h-full flex-col font-sans" suppressHydrationWarning>
        <NextIntlClientProvider>
          <SessionProvider>{children}</SessionProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
