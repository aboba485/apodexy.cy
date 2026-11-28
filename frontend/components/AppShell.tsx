import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Link } from "@/i18n/navigation";
import { SiteHeader, type Role } from "./SiteHeader";

/** Page frame for the officer and contractor workspaces. */
export function AppShell({ role, children }: { role: Role; children: ReactNode }) {
  return (
    <>
      <SiteHeader role={role} />
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-8">{children}</main>
      <SiteFooter />
    </>
  );
}

export function SiteFooter() {
  const t = useTranslations("common");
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

export function LoadingState() {
  const t = useTranslations("common");
  return (
    <div className="flex items-center justify-center py-24 text-sm text-silent" role="status">
      {t("loading")}
    </div>
  );
}

export function ErrorState({ message }: { message: string }) {
  return (
    <div role="alert" className="rounded-md border border-withheld/30 bg-withheld/10 px-4 py-3 text-sm text-withheld">
      {message}
    </div>
  );
}
