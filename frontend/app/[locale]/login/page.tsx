import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";
import { Dot } from "@/components/Dots";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { LoginForm } from "@/components/LoginForm";
import { Wordmark } from "@/components/Wordmark";
import { Link } from "@/i18n/navigation";
import { DEMO_MODE } from "@/lib/config";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("login");
  const tc = await getTranslations("common");
  return { title: `${t("title")} · ${tc("brand")}` };
}

/** Sign in, on the night colour. A row of lit lamps is the only ornament. */
export default async function LoginPage() {
  const t = await getTranslations("login");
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
            {[0, 1, 2, 3, 4].map((i) => (
              <Dot key={i} state="lit" size={12} />
            ))}
          </p>
          <h1 className="mt-5 text-3xl font-extrabold tracking-tight">{t("title")}</h1>
          <p className="mt-2 text-base text-paper/80">{t("intro")}</p>
          {/* The form reads ?next= and ?reason= from the address, which only the browser knows. */}
          <Suspense fallback={null}>
            <LoginForm />
          </Suspense>
        </div>
      </div>
      {DEMO_MODE && <p className="mx-auto w-full max-w-[1440px] px-4 pb-5 text-xs text-paper/50 sm:px-8">{tc("demoBuild")}</p>}
    </main>
  );
}
