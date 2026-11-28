"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "./api";
import type { Session, SessionRole, SignInInput } from "./api/types";

interface SessionState {
  session: Session | null;
  /** "loading" until the first answer from the API; the guards wait for it. */
  status: "loading" | "ready";
  /** True right after the user signed out here: the guard then opens a plain login page. */
  signedOut: boolean;
}

export interface SessionContext extends SessionState {
  /** Null when the email or password is wrong. */
  signIn(input: SignInInput): Promise<Session | null>;
  signInAsDemo(role: SessionRole): Promise<Session>;
  signOut(): Promise<void>;
}

const Context = createContext<SessionContext | null>(null);

/** Holds the signed-in user for the whole app. Rendered once, in the root layout. */
export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ session: null, status: "loading", signedOut: false });

  useEffect(() => {
    let alive = true;
    api
      .getSession()
      .catch(() => null)
      .then((session) => {
        if (alive) setState({ session, status: "ready", signedOut: false });
      });
    return () => {
      alive = false;
    };
  }, []);

  const value = useMemo<SessionContext>(
    () => ({
      ...state,
      async signIn(input) {
        const session = await api.signIn(input);
        if (session) setState({ session, status: "ready", signedOut: false });
        return session;
      },
      async signInAsDemo(role) {
        const session = await api.signInAsDemo(role);
        setState({ session, status: "ready", signedOut: false });
        return session;
      },
      async signOut() {
        await api.signOut();
        setState({ session: null, status: "ready", signedOut: true });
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

/**
 * The page to open after signing in: the requested one when it is a path inside this app
 * that the role may see, else the role's home. Never another site.
 */
export function afterSignIn(next: string | null, role: SessionRole): string {
  const inside = next !== null && next.startsWith("/") && !next.startsWith("//") && !next.includes("://");
  if (!inside || next.startsWith("/login")) return ROLE_HOME[role];
  const area = (Object.keys(ROLE_HOME) as SessionRole[]).find((r) => next === `/${r}` || next.startsWith(`/${r}/`));
  return area && area !== role ? ROLE_HOME[role] : next;
}
