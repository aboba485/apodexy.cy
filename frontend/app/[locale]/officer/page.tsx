import { locale } from "next/root-params";
import { redirect } from "@/i18n/navigation";
import { DEFAULT_LOCALE, isLocale } from "@/i18n/routing";

export default async function OfficerHome() {
  const current = await locale();
  redirect({ href: "/officer/invoices", locale: isLocale(current) ? current : DEFAULT_LOCALE });
}
