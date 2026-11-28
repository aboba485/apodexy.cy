import { Cctv, Lightbulb, MonitorPlay, Trash2, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ServiceType } from "@/lib/api/types";

/** Icon of each city service Apodeixi verifies. Names are in messages: services.<type>. */
export const SERVICE_ICONS: Record<ServiceType, LucideIcon> = {
  lighting: Lightbulb,
  waste: Trash2,
  camera: Cctv,
  info_screen: MonitorPlay,
};

/** The icon of a service, named for screen readers and on hover. */
export function ServiceIcon({ type, className = "h-4 w-4" }: { type: ServiceType; className?: string }) {
  const t = useTranslations("services");
  const Icon = SERVICE_ICONS[type];
  const label = t(`${type}.label`);
  return (
    <span role="img" aria-label={label} title={label} className="inline-flex shrink-0">
      <Icon className={className} aria-hidden />
    </span>
  );
}
