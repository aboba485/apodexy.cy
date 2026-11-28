import { Suspense } from "react";
import { LoadingState } from "@/components/states";
import { OfficerInvoiceView } from "@/components/officer/OfficerInvoiceView";

/** Rendered only after the session check in the workspace layout: not instant by design. */
export const instant = false;

export default function OfficerInvoicePage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <OfficerInvoiceView />
    </Suspense>
  );
}
