import { getTranslations } from "next-intl/server";
import { Dot } from "@/components/Dots";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { Wordmark } from "@/components/Wordmark";
import { Link } from "@/i18n/navigation";
import { pageTitle } from "@/i18n/pageTitle";
import type { NightState } from "@/lib/api/types";

/** A row of lamps with one that stayed dark: the address that leads nowhere. */
const LAMPS: NightState[] = ["lit", "lit", "dark", "lit", "lit"];

export const generateMetadata = pageTitle("notFound");

/** Shown for every address that matches no page, in the language of the address. */
export default async function NotFound() {
  const t = await getTranslations("notFound");
  const tc = await getTranslations("common");
  return (
    <main className="flex flex-1 flex-col bg-night text-paper">
      <div className="mx-auto flex h-14 w-full max-w-[1440px] items-center justify-between px-4 sm:px-8">
        <Link href="/" aria-label={tc("brand")}>
          <Wordmark />
        </Link>
        <LanguageSwitcher />
      </div>
      <div className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="w-full max-w-sm">
          <p className="flex gap-2" aria-hidden>
            {LAMPS.map((state, i) => (
              <Dot key={i} state={state} size={12} />
            ))}
          </p>
          <h1 className="mt-5 text-3xl font-extrabold tracking-tight">{t("title")}</h1>
          <p className="mt-2 text-base text-paper/80">{t("text")}</p>
          <Link
            href="/"
            className="mt-6 inline-flex rounded-md bg-paper px-4 py-2.5 text-sm font-semibold text-night hover:bg-paper/90"
          >
            {t("home")}
          </Link>
        </div>
      </div>
    </main>
  );
}
