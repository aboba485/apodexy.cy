import type { ReactNode } from "react";
import { AppShell } from "@/components/AppShell";

/**
 * The workspace waits for the session check (RequireSession) before it shows anything,
 * so navigations into it are not instant by design. Authorization itself is the API's job.
 */
export const instant = false;

export default function ContractorLayout({ children }: { children: ReactNode }) {
  return <AppShell role="contractor">{children}</AppShell>;
}
