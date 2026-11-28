"use client";

import type { MouseEvent, ReactNode } from "react";
import { Link, useRouter } from "@/i18n/navigation";
import type { SessionRole } from "@/lib/api/types";
import { DEMO_MODE } from "@/lib/config";
import { useSession } from "@/lib/session";

/**
 * A link into a workspace. In demo mode it first signs in as that workspace's demo
 * account, so one click opens the officer or the contractor screens. Without demo mode
 * it is a plain link and the route guard asks for a sign-in.
 */
export function RoleLink({
  role,
  href,
  className,
  current,
  children,
}: {
  /** Null for pages that need no session (the public page). */
  role: SessionRole | null;
  href: string;
  className?: string;
  current?: boolean;
  children: ReactNode;
}) {
  const { session, signInAsDemo } = useSession();
  const router = useRouter();

  async function open(event: MouseEvent<HTMLAnchorElement>) {
    if (!DEMO_MODE || role === null || session?.role === role) return;
    event.preventDefault();
    await signInAsDemo(role);
    router.push(href);
  }

  return (
    <Link href={href} onClick={open} className={className} aria-current={current ? "page" : undefined}>
      {children}
    </Link>
  );
}
