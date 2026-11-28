"use client";

import { useTranslations } from "next-intl";
import { useEffect, type ReactNode } from "react";
import { Link, useRouter } from "@/i18n/navigation";
import { currentLocalPath } from "@/i18n/paths";
import type { Session, SessionRole } from "@/lib/api/types";
import { ROLE_HOME, useSession } from "@/lib/session";
import { LoadingState, ServerUnreachable } from "./states";

/**
 * Signed in, but this workspace belongs to the other role. The page says who is signed
 * in and whom it is for, and offers the user's own workspace or Sign out. Nobody is
 * bounced to the login page while they have a valid session.
 */
function WrongRole({ session, pageRole }: { session: Session; pageRole: SessionRole }) {
  const t = useTranslations("session");
  const { signOut } = useSession();
  return (
    <section className="mx-auto mt-10 w-full max-w-lg rounded-xl border border-ink/10 bg-paper px-6 py-5">
      <h1 className="text-xl font-semibold tracking-tight text-ink">{t("wrongRoleTitle")}</h1>
      <p className="mt-2 text-sm text-ink">
        {t("wrongRole", { name: session.user.name, role: t(`role.${session.role}`), pageFor: t(`pageFor.${pageRole}`) })}
      </p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Link
          href={ROLE_HOME[session.role]}
          className="rounded-md bg-night px-4 py-2.5 text-sm font-semibold text-paper hover:bg-night/90"
        >
          {t(`ownArea.${session.role}`)}
        </Link>
        <button
          type="button"
          onClick={() => void signOut()}
          className="rounded-md border border-ink/20 bg-paper px-4 py-2.5 text-sm font-semibold text-ink hover:bg-limestone"
        >
          {t("signOut")}
        </button>
      </div>
    </section>
  );
}

/**
 * Shows a workspace only to a user signed in with its role. Without a session the user
 * is sent to /login?next=<this page> and comes back here after signing in. Right after
 * signing out, the login page opens without ?next=; when the backend ended the session,
 * it opens with ?reason=expired and says so. A user of the other role stays here and is
 * told so. While the backend is unreachable nobody is redirected: the page says so and waits.
 */
export function RequireSession({ role, children }: { role: SessionRole; children: ReactNode }) {
  const { session, status, ended } = useSession();
  const router = useRouter();
  const signedOut = status === "ready" && session === null;

  useEffect(() => {
    if (!signedOut) return;
    if (ended === "signed_out") {
      router.replace("/login");
      return;
    }
    const { pathname, query } = currentLocalPath();
    const search = new URLSearchParams(query).toString();
    const next = search ? `${pathname}?${search}` : pathname;
    router.replace({ pathname: "/login", query: ended === "expired" ? { next, reason: "expired" } : { next } });
  }, [signedOut, ended, router]);

  if (status === "ready" && session !== null) {
    return session.role === role ? children : <WrongRole session={session} pageRole={role} />;
  }
  // The backend gives no answer: nobody is sent to sign in for that.
  return status === "unreachable" ? <ServerUnreachable /> : <LoadingState />;
}
