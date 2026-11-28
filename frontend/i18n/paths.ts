import { LOCALES } from "./routing";

const PREFIX = new RegExp(`^/(${LOCALES.join("|")})(?=/|$)`);

/**
 * The current page as a path without its language prefix ("/officer/invoices/inv-2026-0042")
 * and its query. Reads the address bar: call it in event handlers and effects, not during
 * render, so dynamic pages still prerender.
 */
export function currentLocalPath(): { pathname: string; query: Record<string, string> } {
  const pathname = window.location.pathname.replace(PREFIX, "") || "/";
  return { pathname, query: Object.fromEntries(new URLSearchParams(window.location.search)) };
}
