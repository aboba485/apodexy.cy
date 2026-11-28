import { Suspense } from "react";
import { LoadingState } from "@/components/AppShell";
import { ContractorInvoiceView } from "@/components/contractor/ContractorInvoiceView";

export default function ContractorInvoicePage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <ContractorInvoiceView />
    </Suspense>
  );
}
