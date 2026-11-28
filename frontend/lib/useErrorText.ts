import { useTranslations } from "next-intl";
import { useCallback } from "react";
import { asApiError } from "./api/errors";

/**
 * Turns any failure into a sentence for the user, in the language of the page.
 * The raw detail (backend message, stack) is never shown: the data layer logs it.
 */
export function useErrorText(): (error: unknown) => string {
  const t = useTranslations("errors");
  return useCallback((error: unknown) => t(asApiError(error).messageKey), [t]);
}
