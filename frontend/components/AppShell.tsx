import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 font-semibold tracking-tight ${className}`}>
      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-700 text-white">
        <ShieldCheck className="h-4 w-4" aria-hidden />
      </span>
      Apodeixi
    </span>
  );
}

/** Header and page frame for the officer and contractor workspaces. */
export function AppShell({
  home,
  workspace,
  organisation,
  children,
}: {
  home: string;
  workspace: string;
  organisation: string;
  children: ReactNode;
}) {
  return (
    <>
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <Link href={home} className="text-slate-900">
            <Logo />
          </Link>
          <div className="min-w-0 text-right leading-tight">
            <p className="truncate text-sm font-medium text-slate-900">{organisation}</p>
            <p className="text-xs text-slate-500">{workspace}</p>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 sm:py-8">{children}</main>
      <footer className="mx-auto flex w-full max-w-6xl items-center justify-between px-4 pb-6 text-xs text-slate-400 sm:px-6">
        <span>Demo build. All figures are illustrative.</span>
        <Link href="/demo/reset" className="text-slate-300 hover:text-slate-500">
          Reset demo
        </Link>
      </footer>
    </>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-slate-200 bg-white shadow-sm ${className}`}>{children}</section>
  );
}

export function LoadingState({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center py-24 text-sm text-slate-500" role="status">
      {label}
    </div>
  );
}

export function ErrorState({ message }: { message: string }) {
  return (
    <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
      {message}
    </div>
  );
}
