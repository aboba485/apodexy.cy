/**
 * Build-time switches. Both fail closed: a production build with no environment
 * variables ships no mock data and no demo controls. See .env.example.
 *
 * NEXT_PUBLIC_USE_MOCKS  true: the built-in mock is the backend. false: the real API.
 * NEXT_PUBLIC_DEMO_MODE  true: role switcher, demo-account shortcuts, "Reset demo",
 *                        the "Demo build" footer. false: sign-in is the only way in.
 *
 * Unset, mocks are on in development and off in production; demo mode is on only in
 * development on mocks. next.config.ts reads this file when the app is compiled and
 * compiles the resolved values in, so the app itself always sees "true" or "false".
 * Demo mode signs in without a password, so it never runs against the real backend:
 * next.config.ts refuses to build that combination.
 */

function flag(value: string | undefined, fallback: boolean): boolean {
  if (value === "true") return true;
  if (value === "false") return false;
  return fallback;
}

const production = process.env.NODE_ENV === "production";

export const USE_MOCKS = flag(process.env.NEXT_PUBLIC_USE_MOCKS, !production);
export const DEMO_MODE = flag(process.env.NEXT_PUBLIC_DEMO_MODE, !production && USE_MOCKS);

/** The one forbidden combination, checked when the app is built or started in development. */
export const FLAGS_PROBLEM =
  DEMO_MODE && !USE_MOCKS
    ? "NEXT_PUBLIC_DEMO_MODE=true needs NEXT_PUBLIC_USE_MOCKS=true: demo mode signs in without a password and must never run against the real backend."
    : null;
