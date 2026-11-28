import { Building2, Globe, HardHat, type LucideIcon } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { SiteFooter } from "@/components/AppShell";
import { RoleLink } from "@/components/RoleLink";
import { SiteHeader } from "@/components/SiteHeader";
import type { SessionRole } from "@/lib/api/types";

const VIEWS: { href: string; icon: LucideIcon; key: "officer" | "contractor" | "public"; role: SessionRole | null }[] = [
  { href: "/officer/invoices", icon: Building2, key: "officer", role: "officer" },
  { href: "/contractor/invoices", icon: HardHat, key: "contractor", role: "contractor" },
  { href: "/public", icon: Globe, key: "public", role: null },
];

export default async function Home() {
  const t = await getTranslations("home");
  return (
    <>
      <SiteHeader />
      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col justify-center px-4 py-12 sm:px-8">
        <h1 className="text-3xl font-extrabold tracking-tight text-ink sm:text-5xl">{t("title")}</h1>
        <p className="mt-4 text-base text-ink/70">{t("choose")}</p>
        <ul className="mt-6 divide-y divide-ink/10 rounded-xl border border-ink/10 bg-paper">
          {VIEWS.map((view) => (
            <li key={view.href}>
              <RoleLink role={view.role} href={view.href} className="flex items-center gap-4 px-5 py-4 hover:bg-limestone/60">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-night text-paper">
                  <view.icon className="h-5 w-5" aria-hidden />
                </span>
                <span className="min-w-0">
                  <span className="block text-base font-semibold text-ink">{t(`${view.key}Title`)}</span>
                  <span className="block text-sm text-ink/70">{t(`${view.key}Text`)}</span>
                </span>
              </RoleLink>
            </li>
          ))}
        </ul>
      </main>
      <SiteFooter />
    </>
  );
}
