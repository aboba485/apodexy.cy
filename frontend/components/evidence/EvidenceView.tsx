import { useTranslations } from "next-intl";
import type { ComponentType } from "react";
import type { InvoiceLine, ServiceType } from "@/lib/api/types";
import { sortLines } from "@/lib/evidence";
import { FillChart, FillChartLegend } from "./FillChart";
import { NightPanel } from "./NightPanel";
import { UptimePanel } from "./UptimePanel";

interface PanelProps {
  /** Lines of one invoice, problem lines first. */
  lines: InvoiceLine[];
  /** Play the one-off entrance, where the view has one. */
  animate: boolean;
}

/** How one service shows its sensor evidence. */
interface ServiceEvidence {
  /** A dark panel above the lines table, with every line on one shared axis. */
  Panel?: ComponentType<PanelProps>;
  /** A small chart inside each row of the lines table, with its key under the table. */
  inline?: { Chart: ComponentType<{ line: InvoiceLine }>; Legend: ComponentType };
}

function CameraUptime({ lines }: PanelProps) {
  return <UptimePanel lines={lines} kind="camera" />;
}

function ScreenUptime({ lines }: PanelProps) {
  return <UptimePanel lines={lines} kind="screen" />;
}

/**
 * The one place that maps a service to its evidence view. The service of the invoice
 * decides, not what its lines happen to contain, so an invoice with no lines still has
 * a view. Screens never branch on the service themselves; a new service is one view and
 * one entry here.
 */
const VIEWS: Record<ServiceType, ServiceEvidence> = {
  lighting: { Panel: NightPanel },
  waste: { inline: { Chart: FillChart, Legend: FillChartLegend } },
  camera: { Panel: CameraUptime },
  info_screen: { Panel: ScreenUptime },
};

/**
 * The evidence panel of an invoice. Renders nothing for a service whose evidence lives in
 * the lines table. When no verification rule exists for the service, it says so above the
 * observations: they are information, and nothing on the invoice can be confirmed by them.
 */
export function EvidenceView({ service, lines, animate = false }: { service: ServiceType; lines: InvoiceLine[]; animate?: boolean }) {
  const t = useTranslations("evidence");
  const ts = useTranslations("services");
  const Panel = VIEWS[service].Panel;
  const noRule = lines.length > 0 && lines.every((line) => !line.evidence.verifiable);
  if (!Panel && !noRule) return null;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      {noRule && (
        <p role="note" className="rounded-xl border border-ink/15 bg-paper px-5 py-3 text-sm text-ink">
          <span className="font-semibold">{t("noRuleTitle", { service: ts(`${service}.label`) })}</span> {t("noRuleText")}
        </p>
      )}
      {Panel && <Panel lines={sortLines(lines)} animate={animate} />}
    </div>
  );
}

/** The per-line chart of a service, for the lines table. Null for a service that uses a panel. */
export function inlineEvidence(service: ServiceType): ServiceEvidence["inline"] | null {
  return VIEWS[service].inline ?? null;
}
