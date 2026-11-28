import { notFound } from "next/navigation";
import { pageTitle } from "@/i18n/pageTitle";

export const generateMetadata = pageTitle("notFound");

/** Any address under a language that matches no page: the localized not-found page. */
export default function UnknownPage() {
  notFound();
}
