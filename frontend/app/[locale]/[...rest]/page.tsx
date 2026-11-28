import { notFound } from "next/navigation";

/** Any address under a language that matches no page: the localized not-found page. */
export default function UnknownPage() {
  notFound();
}
