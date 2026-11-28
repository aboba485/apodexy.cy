"use client";

import { useEffect, useState, type MouseEvent, type ReactNode } from "react";
import { Link, useRouter } from "@/i18n/navigation";
import type { SessionRole } from "@/lib/api/types";
import { DEMO_MODE } from "@/lib/config";
import { useSession } from "@/lib/session";
import { useErrorText } from "@/lib/useErrorText";
import { FloatingAlert } from "./states";

/** How long a failed sign-in stays on screen. */
const ALERT_MS = 6000;

/**
 * A link into a workspace. In demo mode it first signs in as that workspace's demo
 * account, so one click opens the officer or the contractor screens; if that fails, it
 * says why and stays on the page. Without demo mode it is a plain link and the route
 * guard asks for a sign-in.
 */
export function RoleLink({
  role,
  href,
  className,
  current,
  onNavigate,
  children,
}: {
  /** Null for pages that need no session (the public page). */
  role: SessionRole | null;
  href: string;
  className?: string;
  current?: boolean;
  /** Called when the link is followed, for a menu that closes itself. */
  onNavigate?: () => void;
  children: ReactNode;
}) {
  const { session, signInAsDemo } = useSession();
  const router = useRouter();
  const text = useErrorText();
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (error === null) return;
    const timer = setTimeout(() => setError(null), ALERT_MS);
    return () => clearTimeout(timer);
  }, [error]);

  async function open(event: MouseEvent<HTMLAnchorElement>) {
    if (!DEMO_MODE || role === null || session?.role === role) {
      onNavigate?.();
      return;
    }
    event.preventDefault();
    setError(null);
    try {
      await signInAsDemo(role);
      onNavigate?.();
      router.push(href);
    } catch (e) {
      setError(e);
    }
  }

  return (
    <>
      <Link href={href} onClick={open} className={className} aria-current={current ? "page" : undefined}>
        {children}
      </Link>
      {error !== null && <FloatingAlert message={text(error)} />}
    </>
  );
}
