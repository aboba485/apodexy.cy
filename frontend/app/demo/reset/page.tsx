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
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Reset demo</h1>
      <p className="mt-2 text-sm text-slate-600">
        Restores every invoice to its starting state. Approvals, advances and payments made during the
        demo are removed.
      </p>
      <button
        type="button"
        onClick={reset}
        disabled={state === "working"}
        className="mt-6 inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
      >
        <RotateCcw className="h-4 w-4" aria-hidden />
        {state === "working" ? "Resetting…" : "Reset demo"}
      </button>
      {state === "done" && (
        <p role="status" className="mt-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Demo restored to the starting state.
        </p>
      )}
      {state === "error" && (
        <p role="alert" className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {error}
        </p>
      )}
      <nav className="mt-8 flex flex-wrap gap-x-5 gap-y-2 text-sm font-medium text-teal-700">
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
