"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "./api";
import { onSessionEnded } from "./api/sessionEvents";
import type { Session, SessionRole, SignInInput } from "./api/types";

/** Why there is no session any more, when it was this tab that lost it. */
export type SessionEnd = "signed_out" | "expired";

interface SessionState {
  session: Session | null;
  /**
   * "loading" until the first answer from the API; the guards wait for it.
   * "unreachable" while the backend cannot be reached at all: nobody is signed out for
   * that, the app keeps asking until it answers.
   */
  status: "loading" | "ready" | "unreachable";
  /**
   * Set when the session ended here: the user signed out (the guard opens a plain login
   * page), or the backend stopped recognising it (the guard asks to sign in again and
   * remembers the page).
   */
  ended: SessionEnd | null;
}

export interface SessionContext extends SessionState {
  /** Null when the email or password is wrong. */
  signIn(input: SignInInput): Promise<Session | null>;
  signInAsDemo(role: SessionRole): Promise<Session>;
  signOut(): Promise<void>;
}

const Context = createContext<SessionContext | null>(null);

/** How often to ask again for the session while the backend is unreachable. */
const RETRY_MS = 5000;

/** Holds the signed-in user for the whole app. Rendered once, in the root layout. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ session: null, status: "loading", ended: null });

  useEffect(() => {
    let alive = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const session = await api.getSession();
        if (alive) setState({ session, status: "ready", ended: null });
      } catch {
        // No answer is not "signed out": say the server is unreachable and ask again.
        if (!alive) return;
        setState((prev) => (prev.status === "ready" ? prev : { session: null, status: "unreachable", ended: null }));
        retry = setTimeout(load, RETRY_MS);
      }
    };
    void load();
    return () => {
      alive = false;
      clearTimeout(retry);
    };
  }, []);

  // A 401 on any call that needs a session: the backend no longer knows this user.
  useEffect(
    () =>
      onSessionEnded(() => {
        setState((prev) => (prev.session ? { session: null, status: "ready", ended: "expired" } : prev));
      }),
    [],
  );

  const value = useMemo<SessionContext>(
    () => ({
      ...state,
      async signIn(input) {
        const session = await api.signIn(input);
        if (session) setState({ session, status: "ready", ended: null });
        return session;
      },
      async signInAsDemo(role) {
        const session = await api.signInAsDemo(role);
        setState({ session, status: "ready", ended: null });
        return session;
      },
      async signOut() {
        await api.signOut();
        setState({ session: null, status: "ready", ended: "signed_out" });
      },
    }),
    [state],
  );

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useSession(): SessionContext {
  const value = useContext(Context);
  if (!value) throw new Error("useSession must be used inside SessionProvider");
  return value;
}

/** Where each role starts after signing in. */
export const ROLE_HOME: Record<SessionRole, string> = {
  officer: "/officer/invoices",
  contractor: "/contractor/invoices",
};

/** A backslash (browsers read it as "/") or a control character (browsers drop it), anywhere. */
function unsafeInPath(path: string): boolean {
  return path.includes("\\") || [...path].some((char) => char.charCodeAt(0) < 32);
}

/**
 * The page to open after signing in: the requested one when it is a path inside this app
 * that the role may see, else the role's home. Never another site: `next` must start with
 * exactly one "/" and carry nothing a browser could turn into "//host".
 */
export function afterSignIn(next: string | null, role: SessionRole): string {
  const inside = next !== null && next.startsWith("/") && !next.startsWith("//") && !unsafeInPath(next);
  if (!inside || next.startsWith("/login")) return ROLE_HOME[role];
  const area = (Object.keys(ROLE_HOME) as SessionRole[]).find((r) => next === `/${r}` || next.startsWith(`/${r}/`));
  return area && area !== role ? ROLE_HOME[role] : next;
}
