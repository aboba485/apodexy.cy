import type { ReactNode } from "react";
import { AppShell } from "@/components/AppShell";

export default function ContractorLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell
      home="/contractor/invoices"
      organisation="Apodeixi Demo Lighting Services Ltd"
      workspace="Contractor workspace"
    >
      {children}
    </AppShell>
  );
}
