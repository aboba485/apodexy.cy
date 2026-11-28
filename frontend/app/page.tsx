import { Building2, Globe, HardHat } from "lucide-react";
import Link from "next/link";
import { SiteFooter } from "@/components/AppShell";
import { SiteHeader } from "@/components/SiteHeader";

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
    <>
      <SiteHeader />
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-4 py-12 sm:px-8">
        <h1 className="text-3xl font-extrabold tracking-tight text-ink sm:text-5xl">
          Nicosia pays contractors only for work confirmed by city sensors.
        </h1>
        <p className="mt-4 text-base text-ink/70">Choose a view to open.</p>
        <ul className="mt-6 divide-y divide-ink/10 rounded-xl border border-ink/10 bg-paper">
          {VIEWS.map((view) => (
            <li key={view.href}>
              <Link href={view.href} className="flex items-center gap-4 px-5 py-4 hover:bg-limestone/60">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-night text-paper">
                  <view.icon className="h-5 w-5" aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-base font-semibold text-ink">{view.title}</span>
                  <span className="block text-sm text-ink/70">{view.text}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </main>
      <SiteFooter />
    </>
  );
}
