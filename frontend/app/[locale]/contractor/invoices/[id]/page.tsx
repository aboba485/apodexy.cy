import { Suspense } from "react";
import { LoadingState } from "@/components/states";
import { ContractorInvoiceView } from "@/components/contractor/ContractorInvoiceView";
import { pageTitle } from "@/i18n/pageTitle";

export const generateMetadata = pageTitle("contractorInvoice");

/** Rendered only after the session check in the workspace layout: not instant by design. */
export const instant = false;

export default function ContractorInvoicePage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <ContractorInvoiceView />
    </Suspense>
  );
}
