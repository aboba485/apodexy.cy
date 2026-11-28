import { Suspense } from "react";
import { LoadingState } from "@/components/AppShell";
import { OfficerInvoiceView } from "@/components/officer/OfficerInvoiceView";

export default function OfficerInvoicePage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <OfficerInvoiceView />
    </Suspense>
  );
}
