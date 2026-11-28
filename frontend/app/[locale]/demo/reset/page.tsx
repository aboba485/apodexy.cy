import { notFound } from "next/navigation";
import { ResetDemo } from "@/components/ResetDemo";
import { pageTitle } from "@/i18n/pageTitle";
import { DEMO_MODE } from "@/lib/config";

export const generateMetadata = pageTitle(DEMO_MODE ? "reset" : "notFound");

/** Exists only in demo mode. Without it this address is not found, like any unknown page. */
export default function ResetDemoPage() {
  if (!DEMO_MODE) notFound();
  return <ResetDemo />;
}
