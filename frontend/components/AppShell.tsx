import Link from "next/link";
import type { ReactNode } from "react";
import { Dot } from "./Dots";

export type Role = "officer" | "contractor" | "public";

const ROLES: { role: Role; label: string; href: string; workspace: string }[] = [
  { role: "officer", label: "Officer", href: "/officer/invoices", workspace: "Nicosia Municipality · Officer" },
  {
    role: "contractor",
    label: "Contractor",
    href: "/contractor/invoices",
    workspace: "Apodeixi Demo Lighting Services Ltd · Contractor",
  },
  { role: "public", label: "Public", href: "/public", workspace: "Public spending" },
];

/** Wordmark with the lamp-dot mark. Only for the night header. */
export function Wordmark() {
  return (
    <span className="inline-flex items-center gap-2 text-base font-extrabold tracking-tight text-paper">
      <Dot state="lit" size={10} />
      Apodeixi
    </span>
  );
}

/** Night header bar shared by every screen: wordmark, workspace, role switcher, live status. */
export function SiteHeader({ role }: { role?: Role }) {
  const current = ROLES.find((r) => r.role === role);
  return (
    <header className="bg-night text-paper">
      <div className="mx-auto flex h-14 w-full max-w-[1440px] items-center gap-4 px-4 sm:px-8">
        <Link href="/" aria-label="Apodeixi home">
          <Wordmark />
        </Link>
        {current && (
          <p className="min-w-0 truncate border-l border-paper/20 pl-4 text-sm text-paper/80">{current.workspace}</p>
        )}
        <nav aria-label="Switch role" className="ml-auto hidden rounded-md bg-paper/10 p-0.5 md:flex">
          {ROLES.map((r) => (
            <Link
              key={r.role}
              href={r.href}
              aria-current={r.role === role ? "page" : undefined}
              className={`rounded-md px-3 py-1 text-sm font-semibold ${
                r.role === role ? "bg-paper text-night" : "text-paper/75 hover:text-paper"
              }`}
            >
              {r.label}
            </Link>
          ))}
        </nav>
        <p className="hidden shrink-0 items-center gap-2 text-xs text-paper/75 min-[1180px]:flex">
          <span className="h-2 w-2 rounded-full bg-confirmed ring-2 ring-confirmed/40" aria-hidden />
          Smart Nicosia connected · 740 sensors · synced 2 min ago
        </p>
      </div>
    </header>
  );
}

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
  return (
    <footer className="mx-auto flex w-full max-w-[1440px] items-center justify-between px-4 pb-5 text-xs text-silent sm:px-8">
      <span>Demo build. All figures are illustrative.</span>
      <Link href="/demo/reset" className="text-silent/70 hover:text-ink">
        Reset demo
      </Link>
    </footer>
  );
}

/** A plain paper surface with a hairline border. Not everything is a card: use it sparingly. */
export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`rounded-xl border border-ink/10 bg-paper ${className}`}>{children}</section>;
}

export function LoadingState({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center py-24 text-sm text-silent" role="status">
      {label}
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
