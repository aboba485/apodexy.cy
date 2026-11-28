import { ContractorInvoiceList } from "@/components/contractor/ContractorInvoiceList";
import { pageTitle } from "@/i18n/pageTitle";

export const generateMetadata = pageTitle("contractorInvoices");

/** Rendered only after the session check in the workspace layout: not instant by design. */
export const instant = false;

export default function ContractorInvoicesPage() {
  return <ContractorInvoiceList />;
}
