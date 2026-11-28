import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import type { SessionRole } from "@/lib/api/types";
import { DEMO_MODE } from "@/lib/config";
import { RequireSession } from "./RequireSession";
import { SiteHeader } from "./SiteHeader";

/** Page frame for the officer and contractor workspaces: only their role gets past the guard. */
export function AppShell({ role, children }: { role: SessionRole; children: ReactNode }) {
  return (
    <>
      <SiteHeader role={role} />
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-8">
        <RequireSession role={role}>{children}</RequireSession>
      </main>
      <SiteFooter />
    </>
  );
}

/** The demo notice and the way back to the initial state. Not part of a build without demo mode. */
export function SiteFooter() {
  const t = useTranslations("common");
  if (!DEMO_MODE) return null;
  return (
    <footer className="mx-auto flex w-full max-w-[1440px] items-center justify-between px-4 pb-5 text-xs text-silent sm:px-8">
      <span>{t("demoBuild")}</span>
      <Link href="/demo/reset" className="text-silent/70 hover:text-ink">
        {t("resetDemo")}
      </Link>
    </footer>
  );
}

/** A plain paper surface with a hairline border. Not everything is a card: use it sparingly. */
export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-xl border border-ink/10 bg-paper ${className}`}>{children}</section>;
}
