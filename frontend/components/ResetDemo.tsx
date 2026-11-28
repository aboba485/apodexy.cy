"use client";

import { RotateCcw } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { RoleLink } from "./RoleLink";
import { api } from "@/lib/api";
import { useErrorText } from "@/lib/useErrorText";

type State = "idle" | "working" | "done" | "error";

/** Restores the initial demo state. Rendered only in demo mode (see the page). */
export function ResetDemo() {
  const t = useTranslations("reset");
  const [state, setState] = useState<State>("idle");
  const text = useErrorText();
  const [error, setError] = useState<unknown>(null);

  async function reset() {
    setState("working");
    try {
      await api.resetDemo();
      setState("done");
    } catch (e) {
      setError(e);
      setState("error");
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-12">
      <h1 className="text-xl font-semibold tracking-tight text-ink">{t("title")}</h1>
      <p className="mt-2 text-sm text-muted">{t("text")}</p>
      <button
        type="button"
        onClick={reset}
        disabled={state === "working"}
        className="mt-6 inline-flex items-center justify-center gap-2 rounded-md bg-night px-4 py-2.5 text-sm font-semibold text-paper hover:bg-night/90 disabled:opacity-50"
      >
        <RotateCcw className="h-4 w-4" aria-hidden />
        {state === "working" ? t("working") : t("button")}
      </button>
      {state === "done" && (
        <p role="status" className="mt-4 rounded-md bg-confirmed/10 px-3 py-2 text-sm text-confirmed">
          {t("done")}
        </p>
      )}
      {state === "error" && (
        <p role="alert" className="mt-4 rounded-md bg-withheld/10 px-3 py-2 text-sm text-withheld">
          {text(error)}
        </p>
      )}
      <nav className="mt-8 flex flex-wrap gap-x-5 gap-y-2 text-sm font-semibold text-ink">
        <RoleLink role="officer" href="/officer/invoices" className="hover:underline">
          {t("officer")}
        </RoleLink>
        <RoleLink role="contractor" href="/contractor/invoices" className="hover:underline">
          {t("contractor")}
        </RoleLink>
        <RoleLink role={null} href="/public" className="hover:underline">
          {t("public")}
        </RoleLink>
      </nav>
    </main>
  );
}
