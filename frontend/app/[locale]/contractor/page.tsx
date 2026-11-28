import { locale } from "next/root-params";
import { redirect } from "@/i18n/navigation";
import { DEFAULT_LOCALE, isLocale } from "@/i18n/routing";

export default async function ContractorHome() {
  const current = await locale();
  redirect({ href: "/contractor/invoices", locale: isLocale(current) ? current : DEFAULT_LOCALE });
}
