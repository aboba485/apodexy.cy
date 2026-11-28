import type { ReactNode } from "react";
import { AppShell } from "@/components/AppShell";

export default function OfficerLayout({ children }: { children: ReactNode }) {
  return <AppShell role="officer">{children}</AppShell>;
}
