import type { ReactNode } from "react";
import { AppShell } from "@/components/AppShell";

export default function OfficerLayout({ children }: { children: ReactNode }) {
  return (
    <AppShell home="/officer/invoices" organisation="Nicosia Municipality" workspace="Officer workspace">
      {children}
    </AppShell>
  );
}
