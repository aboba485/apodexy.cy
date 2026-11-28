import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import type en from "../messages/en.json";

/** The pages that have a title of their own: messages `meta.pages.<page>`. */
export type TitledPage = keyof (typeof en)["meta"]["pages"];

/**
 * generateMetadata for a page: its title in the language of the address. The root
 * layout adds the brand ("Invoices · Apodeixi").
 */
export function pageTitle(page: TitledPage): () => Promise<Metadata> {
  return async () => {
    const t = await getTranslations("meta");
    return { title: t(`pages.${page}`) };
  };
}
