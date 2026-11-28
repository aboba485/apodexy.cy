"use client";

import Link from "next/link";
import { api } from "@/lib/api";
import type { Workspace } from "@/lib/api/types";
import { sensorsInUse } from "@/lib/cityStatus";
import { formatAgo } from "@/lib/format";
import { usePolling } from "@/lib/usePolling";
import { Dot } from "./Dots";

export type Role = "officer" | "contractor" | "public";

const ROLES: { role: Role; label: string; href: string }[] = [
  { role: "officer", label: "Officer", href: "/officer/invoices" },
  { role: "contractor", label: "Contractor", href: "/contractor/invoices" },
  { role: "public", label: "Public", href: "/public" },
];

/** What the header knows about the workspace, with the sync time already put in words. */
interface HeaderData {
  workspace: Workspace;
  /** "2 min ago" */
  synced: string;
}

/**
 * The last workspace seen in this tab. The header remounts when the role changes;
 * showing the last answer until the fresh one arrives keeps it from jumping.
 */
let lastSeen: HeaderData | null = null;

async function loadHeader(): Promise<HeaderData> {
  const workspace = await api.getWorkspace();
  // The clock is read with each fetch, not during render.
  lastSeen = { workspace, synced: formatAgo(workspace.synced_at, Date.now()) };
  return lastSeen;
}

/** Whose workspace this is: the names come from the data layer, the role is the screen's own. */
function workspaceName(role: Role, workspace: Workspace): string {
  if (role === "officer") return `${workspace.municipality.name} · Officer`;
  if (role === "contractor") return `${workspace.contractor.name} · Contractor`;
  return "Public spending";
}

/** Wordmark with the lamp-dot mark. Only for the night header. */
function Wordmark() {
  return (
    <span className="inline-flex items-center gap-2 text-base font-extrabold tracking-tight text-paper">
      <Dot state="lit" size={10} />
      Apodeixi
    </span>
  );
}

/** Night header bar shared by every screen: wordmark, workspace, role switcher, live status. */
export function SiteHeader({ role }: { role?: Role }) {
  const { data, error } = usePolling("workspace", loadHeader);
  const header = data ?? lastSeen;
  return (
    <header className="bg-night text-paper">
      <div className="mx-auto flex h-14 w-full max-w-[1440px] items-center gap-4 px-4 sm:px-8">
        <Link href="/" aria-label="Apodeixi home">
          <Wordmark />
        </Link>
        {role && header && (
          <p className="min-w-0 truncate border-l border-paper/20 pl-4 text-sm text-paper/80">
            {workspaceName(role, header.workspace)}
          </p>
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
        {header && (
          <p className="hidden shrink-0 items-center gap-2 text-xs text-paper/75 min-[1180px]:flex">
            <span className="h-2 w-2 rounded-full bg-confirmed ring-2 ring-confirmed/40" aria-hidden />
            Smart Nicosia connected · {sensorsInUse(header.workspace.city_status)} sensors in use · synced{" "}
            {header.synced}
          </p>
        )}
        {!header && error && (
          <p role="status" className="hidden shrink-0 items-center gap-2 text-xs text-paper/75 min-[1180px]:flex">
            <span className="h-2 w-2 rounded-full bg-silent" aria-hidden />
            Smart Nicosia not reachable
          </p>
        )}
      </div>
    </header>
  );
}
