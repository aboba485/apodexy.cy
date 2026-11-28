import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from "next/constants";
import createNextIntlPlugin from "next-intl/plugin";
import { DEMO_MODE, FLAGS_PROBLEM, USE_MOCKS } from "./lib/config";

const nextConfig: NextConfig = {
  // Hide the dev-mode badge so it never shows up in the demo.
  devIndicators: false,
  cacheComponents: true,
  // The flags as resolved here (defaults applied) are compiled into the app as constants,
  // so the bundler can drop what a build does not use: the mock, above all.
  env: {
    NEXT_PUBLIC_USE_MOCKS: String(USE_MOCKS),
    NEXT_PUBLIC_DEMO_MODE: String(DEMO_MODE),
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

// Messages and the request locale come from i18n/request.ts.
const withNextIntl = createNextIntlPlugin();

export default function config(phase: string): NextConfig {
  // The flags are fixed when the app is compiled: refuse a forbidden combination there.
  if (FLAGS_PROBLEM !== null && (phase === PHASE_PRODUCTION_BUILD || phase === PHASE_DEVELOPMENT_SERVER)) {
    throw new Error(FLAGS_PROBLEM);
  }
  return withNextIntl(nextConfig);
}
