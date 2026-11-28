import { useLocale } from "next-intl";
import { formatFor, type Format } from "./format";

/** The formatter for the language of the page. */
export function useFormat(): Format {
  return formatFor(useLocale());
}
