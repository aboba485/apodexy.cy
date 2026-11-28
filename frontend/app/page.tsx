import { ArrowRight, Building2, Globe, HardHat } from "lucide-react";
import Link from "next/link";
import { Logo } from "@/components/AppShell";

const VIEWS = [
  {
    href: "/officer/invoices",
    icon: Building2,
    title: "Municipality officer",
    text: "Review invoices checked against city sensors, approve the confirmed amount and pay.",
  },
  {
    href: "/contractor/invoices",
    icon: HardHat,
    title: "Contractor",
    text: "Follow your invoices and get paid today with an advance from Bank of Cyprus.",
  },
  {
    href: "/public",
    icon: Globe,
    title: "Public page",
    text: "See where the city's money goes and how much of the work was confirmed.",
  },
];

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-4 py-12 sm:px-6">
      <Logo className="text-xl text-slate-900" />
      <h1 className="mt-6 text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl">
        Nicosia pays contractors only for work confirmed by city sensors.
      </h1>
      <p className="mt-3 text-slate-600">Choose a view to open.</p>
      <ul className="mt-8 grid gap-3">
        {VIEWS.map((view) => (
          <li key={view.href}>
            <Link
              href={view.href}
              className="group flex items-center gap-4 rounded-xl border border-slate-200 bg-white p-4 shadow-sm transition hover:border-teal-600 hover:shadow"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
                <view.icon className="h-5 w-5" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-slate-900">{view.title}</span>
                <span className="block text-sm text-slate-600">{view.text}</span>
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 text-slate-400 transition group-hover:text-teal-700" aria-hidden />
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-8 text-xs text-slate-400">Demo build. All figures are illustrative.</p>
    </main>
  );
}
