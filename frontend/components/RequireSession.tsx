"use client";

import { useEffect, type ReactNode } from "react";
import { useRouter } from "@/i18n/navigation";
import { currentLocalPath } from "@/i18n/paths";
import type { SessionRole } from "@/lib/api/types";
import { useSession } from "@/lib/session";
import { LoadingState, ServerUnreachable } from "./states";

/**
 * Shows a workspace only to a user signed in with its role. Anyone else is sent to
 * /login?next=<this page> and comes back here after signing in. Right after signing
 * out, the login page opens without ?next=; when the backend ended the session, it
 * opens with ?reason=expired and says so. While the backend is unreachable nobody is
 * redirected: the page says so and waits.
 */
export function RequireSession({ role, children }: { role: SessionRole; children: ReactNode }) {
  const { session, status, ended } = useSession();
  const router = useRouter();
  const allowed = status === "ready" && session?.role === role;

  useEffect(() => {
    if (status !== "ready" || allowed) return;
    if (ended === "signed_out") {
      router.replace("/login");
      return;
    }
    const { pathname, query } = currentLocalPath();
    const search = new URLSearchParams(query).toString();
    const next = search ? `${pathname}?${search}` : pathname;
    router.replace({ pathname: "/login", query: ended === "expired" ? { next, reason: "expired" } : { next } });
  }, [status, allowed, ended, router]);

  if (allowed) return children;
  // The backend gives no answer: nobody is sent to sign in for that.
  return status === "unreachable" ? <ServerUnreachable /> : <LoadingState />;
}
