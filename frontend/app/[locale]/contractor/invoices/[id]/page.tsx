import { Suspense } from "react";
import { LoadingState } from "@/components/states";
import { ContractorInvoiceView } from "@/components/contractor/ContractorInvoiceView";

/** Rendered only after the session check in the workspace layout: not instant by design. */
export const instant = false;

export default function ContractorInvoicePage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <ContractorInvoiceView />
    </Suspense>
  );
}
