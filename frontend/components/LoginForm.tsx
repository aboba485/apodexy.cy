"use client";

import { useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useRouter } from "@/i18n/navigation";
import type { Session, SessionRole } from "@/lib/api/types";
import { DEMO_MODE } from "@/lib/config";
import { afterSignIn, useSession } from "@/lib/session";
import { useErrorText } from "@/lib/useErrorText";

/** "invalid": wrong email or password. Otherwise the failure itself, shown in the reader's words. */
type Problem = "invalid" | { failure: unknown } | null;

const inputClass =
  "mt-1.5 w-full rounded-md border border-ink/20 bg-paper px-3 py-2.5 text-base text-ink outline-none focus:border-night focus:ring-2 focus:ring-night/20";

/** Email and password, plus the demo-account shortcuts in demo mode. */
export function LoginForm() {
  const t = useTranslations("login");
  const text = useErrorText();
  const { signIn, signInAsDemo } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);
  // The backend stopped recognising the session and the guard sent the user here.
  const sessionEnded = params.get("reason") === "expired";

  /** Back to the page that asked for a sign-in (?next=), if the role may see it. */
  function enter(session: Session) {
    router.replace(afterSignIn(params.get("next"), session.role));
  }

  async function attempt(signInNow: () => Promise<Session | null>) {
    setBusy(true);
    setProblem(null);
    try {
      const session = await signInNow();
      if (session) return enter(session);
      setProblem("invalid");
    } catch (failure) {
      setProblem({ failure });
    }
    setBusy(false);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void attempt(() => signIn({ email, password }));
  }

  const demo = (role: SessionRole) => void attempt(() => signInAsDemo(role));

  return (
    <>
      {sessionEnded && problem === null && (
        <p role="status" className="mt-5 rounded-md border border-paper/25 px-3 py-2 text-sm font-semibold text-paper">
          {t("sessionEnded")}
        </p>
      )}
      <form onSubmit={submit} className="mt-6 rounded-xl bg-paper p-5 text-ink shadow-order" noValidate>
        <label htmlFor="email" className="block text-sm font-semibold">
          {t("email")}
        </label>
        <input
          id="email"
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={inputClass}
        />
        <label htmlFor="password" className="mt-4 block text-sm font-semibold">
          {t("password")}
        </label>
        <input
          id="password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className={inputClass}
        />
        {problem !== null && (
          <p role="alert" className="mt-4 rounded-md bg-withheld/10 px-3 py-2 text-sm text-withheld">
            {problem === "invalid" ? t("invalid") : text(problem.failure)}
          </p>
        )}
        <button
          type="submit"
          disabled={busy || email.trim() === "" || password === ""}
          className="mt-5 inline-flex w-full items-center justify-center rounded-md bg-night px-4 py-3 text-base font-semibold text-paper hover:bg-night/90 disabled:cursor-not-allowed disabled:bg-silent"
        >
          {busy ? t("submitting") : t("submit")}
        </button>
      </form>
      {DEMO_MODE && (
        <div className="mt-4 flex flex-wrap justify-center gap-x-5 gap-y-2 text-sm text-paper/70">
          <button type="button" disabled={busy} onClick={() => demo("officer")} className="underline-offset-4 hover:text-paper hover:underline">
            {t("demoOfficer")}
          </button>
          <button type="button" disabled={busy} onClick={() => demo("contractor")} className="underline-offset-4 hover:text-paper hover:underline">
            {t("demoContractor")}
          </button>
        </div>
      )}
    </>
  );
}
