import { useTranslations } from "next-intl";
import type { ApiError } from "@/lib/api/errors";
import { useErrorText } from "@/lib/useErrorText";

export function LoadingState() {
  const t = useTranslations("common");
  return (
    <div className="flex items-center justify-center py-24 text-sm text-muted" role="status">
      {t("loading")}
    </div>
  );
}

export function ErrorState({ message }: { message: string }) {
  return (
    <div role="alert" className="rounded-md border border-withheld/30 bg-withheld/10 px-4 py-3 text-sm text-withheld">
      {message}
    </div>
  );
}

/** An alert above the page, for a failed action whose control has no room for a message. */
export function FloatingAlert({ message }: { message: string }) {
  return (
    <p
      role="alert"
      className="fixed inset-x-4 bottom-4 z-50 mx-auto w-fit max-w-md rounded-md border border-paper/25 bg-night px-4 py-2.5 text-sm font-semibold text-paper"
    >
      {message}
    </p>
  );
}

/** The backend cannot be reached. Not an alarm and not a sign-out: the app keeps trying. */
export function ServerUnreachable() {
  const t = useTranslations("errors");
  return (
    <div role="status" className="rounded-md border border-ink/15 bg-paper px-4 py-3 text-sm font-semibold text-ink">
      {t("network")}
    </div>
  );
}

/**
 * A failed API call, in the reader's language. An unreachable server is not an alarm:
 * the page keeps what it has and says it is retrying. `notFound` replaces the generic
 * wording when the thing asked for does not exist for this user (404 or 403).
 */
export function ApiProblem({ error, notFound }: { error: ApiError; notFound?: string }) {
  const text = useErrorText();
  if (error.code === "network") return <ServerUnreachable />;
  const missing = error.code === "not_found" || error.code === "forbidden";
  return <ErrorState message={missing && notFound ? notFound : text(error)} />;
}
