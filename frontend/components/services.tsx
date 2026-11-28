import { Cctv, Lightbulb, MonitorPlay, Trash2, type LucideIcon } from "lucide-react";
import type { ServiceType } from "@/lib/api/types";

/** Name, device noun and icon of each city service Apodeixi verifies. */
export const SERVICES: Record<ServiceType, { label: string; devices: string; icon: LucideIcon }> = {
  lighting: { label: "Street lights", devices: "Street lights", icon: Lightbulb },
  waste: { label: "Waste collection", devices: "Bins", icon: Trash2 },
  camera: { label: "Cameras", devices: "Cameras", icon: Cctv },
  info_screen: { label: "Info screens", devices: "Info screens", icon: MonitorPlay },
};

/** The icon of a service, named for screen readers and on hover. */
export function ServiceIcon({ type, className = "h-4 w-4" }: { type: ServiceType; className?: string }) {
  const service = SERVICES[type];
  return (
    <span role="img" aria-label={service.label} title={service.label} className="inline-flex shrink-0">
      <service.icon className={className} aria-hidden />
    </span>
  );
}

/** What a working and a not-working device of each service is called on the public page. */
export const CITY_WORDS: Record<ServiceType, { working: string; notWorking: string }> = {
  lighting: { working: "on last night", notWorking: "dark" },
  waste: { working: "reporting", notWorking: "faulty" },
  camera: { working: "online", notWorking: "offline" },
  info_screen: { working: "healthy", notWorking: "offline" },
};
