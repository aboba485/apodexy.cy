import type { ReactNode } from "react";
import { AppShell } from "@/components/AppShell";

export default function ContractorLayout({ children }: { children: ReactNode }) {
  return <AppShell role="contractor">{children}</AppShell>;
}
