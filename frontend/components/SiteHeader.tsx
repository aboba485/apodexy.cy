"use client";

import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { api } from "@/lib/api";
import type { Workspace } from "@/lib/api/types";
import { sensorsInUse } from "@/lib/cityStatus";
import { useFormat } from "@/lib/useFormat";
import { usePartyName } from "@/lib/usePartyName";
import { usePolling } from "@/lib/usePolling";
import { Dot } from "./Dots";
import { LanguageSwitcher } from "./LanguageSwitcher";

export type Role = "officer" | "contractor" | "public";

const ROLES: { role: Role; href: string }[] = [
  { role: "officer", href: "/officer/invoices" },
  { role: "contractor", href: "/contractor/invoices" },
  { role: "public", href: "/public" },
];

/** The workspace and the moment it was fetched, so "synced 2 min ago" is worked out without reading the clock in render. */
interface HeaderData {
  workspace: Workspace;
  fetchedAt: number;
}

/**
 * The last workspace seen in this tab. The header remounts when the role changes;
 * showing the last answer until the fresh one arrives keeps it from jumping.
 */
let lastSeen: HeaderData | null = null;

async function loadHeader(): Promise<HeaderData> {
  lastSeen = { workspace: await api.getWorkspace(), fetchedAt: Date.now() };
  return lastSeen;
}

/** Wordmark with the lamp-dot mark. Only for the night header. */
function Wordmark() {
  const t = useTranslations("common");
  return (
    <span className="inline-flex items-center gap-2 text-base font-extrabold tracking-tight text-paper">
      <Dot state="lit" size={10} />
      {t("brand")}
    </span>
  );
}

/** Night header bar shared by every screen: wordmark, workspace, role switcher, live status, language. */
export function SiteHeader({ role }: { role?: Role }) {
  const t = useTranslations("header");
  const f = useFormat();
  const nameOf = usePartyName();
  const { data, error } = usePolling("workspace", loadHeader);
  const header = data ?? lastSeen;

  // Whose workspace this is: the names come from the data layer, the role is the screen's own.
  const workspace =
    role && header
      ? role === "public"
        ? t("workspace.public")
        : t(`workspace.${role}`, {
            organisation: nameOf(role === "officer" ? header.workspace.municipality : header.workspace.contractor),
          })
      : null;

  return (
    <header className="bg-night text-paper">
      <div className="mx-auto flex h-14 w-full max-w-[1440px] items-center gap-3 px-4 sm:px-8">
        <Link href="/" aria-label={t("home")} className="shrink-0">
          <Wordmark />
        </Link>
        {workspace && (
          // Shrinks last (factor 1 against the chip's 10): the status chip wraps onto two lines first.
          <p className="min-w-0 shrink truncate border-l border-paper/20 pl-3 text-sm text-paper/80 min-[1280px]:shrink-0">{workspace}</p>
        )}
        <nav aria-label={t("switchRole")} className="ml-auto hidden shrink-0 rounded-md bg-paper/10 p-0.5 md:flex">
          {ROLES.map((r) => (
            <Link
              key={r.role}
              href={r.href}
              aria-current={r.role === role ? "page" : undefined}
              className={`whitespace-nowrap rounded-md px-2.5 py-1 text-sm font-semibold ${
                r.role === role ? "bg-paper text-night" : "text-paper/75 hover:text-paper"
              }`}
            >
              {t(`roles.${r.role}`)}
            </Link>
          ))}
        </nav>
        {header && (
          <p className="hidden min-w-[18rem] shrink-[10] items-center gap-2 text-xs text-paper/75 min-[1180px]:flex">
            <span className="h-2 w-2 shrink-0 rounded-full bg-confirmed ring-2 ring-confirmed/40" aria-hidden />
            {/* One line when there is room; two balanced lines when the language is longer. */}
            <span className="line-clamp-2 text-balance leading-4">
              {t("connected", {
                count: sensorsInUse(header.workspace.city_status),
                ago: f.ago(header.workspace.synced_at, header.fetchedAt),
              })}
            </span>
          </p>
        )}
        {!header && error && (
          <p role="status" className="hidden shrink-0 items-center gap-2 text-xs text-paper/75 min-[1180px]:flex">
            <span className="h-2 w-2 rounded-full bg-silent" aria-hidden />
            {t("unreachable")}
          </p>
        )}
        <span className="ml-auto shrink-0 md:ml-0">
          <LanguageSwitcher />
        </span>
      </div>
    </header>
  );
}
