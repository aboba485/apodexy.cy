"use client";

import { RotateCcw } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";

type State = "idle" | "working" | "done" | "error";

export default function ResetDemoPage() {
  const [state, setState] = useState<State>("idle");
  const [error, setError] = useState("");

  async function reset() {
    setState("working");
    try {
      await api.resetDemo();
      setState("done");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Reset failed");
      setState("error");
    }
  }

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-12">
      <h1 className="text-xl font-semibold tracking-tight text-ink">Reset demo</h1>
      <p className="mt-2 text-sm text-ink/70">
        Restores every invoice to its starting state. Approvals, advances and payments made during the
        demo are removed.
      </p>
      <button
        type="button"
        onClick={reset}
        disabled={state === "working"}
        className="mt-6 inline-flex items-center justify-center gap-2 rounded-md bg-night px-4 py-2.5 text-sm font-semibold text-paper hover:bg-night disabled:opacity-50"
      >
        <RotateCcw className="h-4 w-4" aria-hidden />
        {state === "working" ? "Resetting…" : "Reset demo"}
      </button>
      {state === "done" && (
        <p role="status" className="mt-4 rounded-md bg-confirmed/10 px-3 py-2 text-sm text-confirmed">
          Demo restored to the starting state.
        </p>
      )}
      {state === "error" && (
        <p role="alert" className="mt-4 rounded-md bg-withheld/10 px-3 py-2 text-sm text-withheld">
          {error}
        </p>
      )}
      <nav className="mt-8 flex flex-wrap gap-x-5 gap-y-2 text-sm font-semibold text-ink">
        <Link href="/officer/invoices" className="hover:underline">
          Officer inbox
        </Link>
        <Link href="/contractor/invoices" className="hover:underline">
          Contractor invoices
        </Link>
        <Link href="/public" className="hover:underline">
          Public page
        </Link>
      </nav>
    </main>
  );
}
