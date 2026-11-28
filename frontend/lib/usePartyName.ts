import { useLocale } from "next-intl";
import { useCallback } from "react";
import type { Party } from "./api/types";

/** The name of an organisation in the language of the page, if the API gives one; else its own name. */
export function usePartyName(): (party: Party) => string {
  const locale = useLocale();
  return useCallback((party: Party) => party.names?.[locale] ?? party.name, [locale]);
}
