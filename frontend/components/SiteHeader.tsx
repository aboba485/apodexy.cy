"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Link } from "@/i18n/navigation";
import { api } from "@/lib/api";
import type { SessionRole, Workspace } from "@/lib/api/types";
import { sensorsInUse } from "@/lib/cityStatus";
import { DEMO_MODE } from "@/lib/config";
import { useSession } from "@/lib/session";
import { useFormat } from "@/lib/useFormat";
import { usePartyName } from "@/lib/usePartyName";
import { usePolling } from "@/lib/usePolling";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { RoleLink } from "./RoleLink";
import { Wordmark } from "./Wordmark";

export type Role = SessionRole | "public";

const ROLES: { role: Role; href: string }[] = [
  { role: "officer", href: "/officer/invoices" },
  { role: "contractor", href: "/contractor/invoices" },
  { role: "public", href: "/public" },
];

/** The platform status and the moment it was fetched, so "synced 2 min ago" needs no clock in render. */
interface HeaderData {
  workspace: Workspace;
  fetchedAt: number;
}

/**
 * The last status seen in this tab. The header remounts when the page changes;
 * showing the last answer until the fresh one arrives keeps it from jumping.
 */
let lastSeen: HeaderData | null = null;

async function loadHeader(): Promise<HeaderData> {
  lastSeen = { workspace: await api.getWorkspace(), fetchedAt: Date.now() };
  return lastSeen;
}

/**
 * Demo mode: Officer | Contractor | Public. Each one signs in as its demo account.
 * A row of three on a wide screen; on a phone, one button that opens the same three.
 */
function RoleSwitcher({ role }: { role?: Role }) {
  const t = useTranslations("header");
  const [open, setOpen] = useState(false);
  const links = (itemClass: (current: boolean) => string) =>
    ROLES.map((r) => (
      <RoleLink
        key={r.role}
        role={r.role === "public" ? null : r.role}
        href={r.href}
        current={r.role === role}
        onNavigate={() => setOpen(false)}
        className={itemClass(r.role === role)}
      >
        {t(`roles.${r.role}`)}
      </RoleLink>
    ));
  return (
    <>
      <nav aria-label={t("switchRole")} className="hidden shrink-0 rounded-md bg-paper/10 p-0.5 md:flex">
        {links(
          (current) =>
            `whitespace-nowrap rounded-md px-2.5 py-1 text-sm font-semibold ${current ? "bg-paper text-night" : "text-paper/75 hover:text-paper"}`,
        )}
      </nav>
      <div className="relative shrink-0 md:hidden" onKeyDown={(e) => e.key === "Escape" && setOpen(false)}>
        <button
          type="button"
          aria-expanded={open}
          aria-controls="role-menu"
          onClick={() => setOpen(!open)}
          className="flex items-center gap-1 rounded-md bg-paper/10 px-2.5 py-1 text-sm font-semibold text-paper"
        >
          {role ? t(`roles.${role}`) : t("roleMenu")}
          <ChevronDown className={`h-4 w-4 ${open ? "rotate-180" : ""}`} aria-hidden />
        </button>
        {open && (
          <nav
            id="role-menu"
            aria-label={t("switchRole")}
            className="absolute right-0 top-full z-40 mt-1 grid min-w-40 gap-0.5 rounded-md border border-ink/10 bg-paper p-1"
          >
            {links(
              (current) =>
                `whitespace-nowrap rounded-md px-3 py-2 text-sm font-semibold text-ink ${current ? "bg-limestone" : "hover:bg-limestone"}`,
            )}
          </nav>
        )}
      </div>
    </>
  );
}

/**
 * Without demo mode: the signed-in user and Sign out, or Sign in. Signing out on a
 * workspace page leads to the login page through the route guard.
 */
function UserMenu() {
  const t = useTranslations("session");
  const { session, status, signOut } = useSession();
  if (status !== "ready") return null;
  if (!session) {
    return (
      <Link href="/login" className="shrink-0 rounded-md border border-paper/25 px-2.5 py-1 text-sm font-semibold hover:bg-paper/10">
        {t("signIn")}
      </Link>
    );
  }
  return (
    <div className="flex shrink-0 items-center gap-3 text-sm">
      <span className="hidden font-semibold text-paper sm:inline">{session.user.name}</span>
      <button
        type="button"
        onClick={() => void signOut()}
        className="rounded-md border border-paper/25 px-2.5 py-1 font-semibold text-paper hover:bg-paper/10"
      >
        {t("signOut")}
      </button>
    </div>
  );
}

/** Night header bar shared by every screen: wordmark, workspace, role or user, live status, language. */
export function SiteHeader({ role }: { role?: Role }) {
  const t = useTranslations("header");
  const f = useFormat();
  const nameOf = usePartyName();
  const { session } = useSession();
  const { data, error } = usePolling("workspace", loadHeader);
  const header = data ?? lastSeen;
  // The sensor count and the sync time are shown when the platform reports them.
  const chip = ({ workspace: status, fetchedAt }: HeaderData) => {
    if (status.synced_at === null) return t("connectedOnly");
    const ago = f.ago(status.synced_at, fetchedAt);
    return status.city_status.length > 0 ? t("connected", { count: sensorsInUse(status.city_status), ago }) : t("connectedSynced", { ago });
  };

  // Whose workspace this is: the organisation comes from the session, the role is the screen's own.
  const workspace =
    role === "public"
      ? t("workspace.public")
      : role && session?.role === role
        ? t(`workspace.${role}`, { organisation: nameOf(session.organisation) })
        : null;

  return (
    <header className="bg-night text-paper">
      <div className="mx-auto flex h-14 w-full max-w-[1440px] items-center gap-3 px-4 sm:px-8">
        <Link href="/" aria-label={t("home")} className="shrink-0">
          <Wordmark />
        </Link>
        {workspace && (
          // Shrinks last (factor 1 against the chip's 10): the status chip wraps onto two lines first.
          // In demo mode on a phone the role menu already names the role, and takes this room.
          <p
            className={`min-w-0 shrink truncate border-l border-paper/20 pl-3 text-sm text-paper/80 min-[1280px]:shrink-0 ${DEMO_MODE ? "max-md:hidden" : ""}`}
          >
            {workspace}
          </p>
        )}
        <span className="ml-auto" aria-hidden />
        {DEMO_MODE && <RoleSwitcher role={role} />}
        {header && (
          <p className="hidden min-w-[18rem] shrink-[10] items-center gap-2 text-xs text-paper/75 min-[1180px]:flex">
            <span className="h-2 w-2 shrink-0 rounded-full bg-confirmed ring-2 ring-confirmed/40" aria-hidden />
            {/* One line when there is room; two balanced lines when the language is longer. */}
            <span className="line-clamp-2 text-balance leading-4">
              {chip(header)}
            </span>
          </p>
        )}
        {!header && error && (
          <p role="status" className="hidden shrink-0 items-center gap-2 text-xs text-paper/75 min-[1180px]:flex">
            <span className="h-2 w-2 rounded-full bg-silent" aria-hidden />
            {t("unreachable")}
          </p>
        )}
        {!DEMO_MODE && <UserMenu />}
        <span className="shrink-0">
          <LanguageSwitcher />
        </span>
      </div>
    </header>
  );
}
