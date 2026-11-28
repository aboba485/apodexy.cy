"use client";

import { useEffect, type ReactNode } from "react";
import { useRouter } from "@/i18n/navigation";
import { currentLocalPath } from "@/i18n/paths";
import type { SessionRole } from "@/lib/api/types";
import { useSession } from "@/lib/session";
import { LoadingState } from "./states";

/**
 * Shows a workspace only to a user signed in with its role. Anyone else is sent to
 * /login?next=<this page> and comes back here after signing in. Right after signing
 * out, the login page opens without ?next=.
 */
export function RequireSession({ role, children }: { role: SessionRole; children: ReactNode }) {
  const { session, status, signedOut } = useSession();
  const router = useRouter();
  const allowed = status === "ready" && session?.role === role;

  useEffect(() => {
    if (status !== "ready" || allowed) return;
    if (signedOut) {
      router.replace("/login");
      return;
    }
    const { pathname, query } = currentLocalPath();
    const search = new URLSearchParams(query).toString();
    router.replace({ pathname: "/login", query: { next: search ? `${pathname}?${search}` : pathname } });
  }, [status, allowed, signedOut, router]);

  return allowed ? children : <LoadingState />;
}
