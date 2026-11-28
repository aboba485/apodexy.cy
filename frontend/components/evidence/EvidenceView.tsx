import type { ComponentType } from "react";
import type { EvidenceKind, InvoiceLine } from "@/lib/api/types";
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
 * The one place that maps a service to its evidence view. Screens never branch on
 * the service themselves; a new service is one view and one entry here.
 */
const VIEWS: Record<EvidenceKind, ServiceEvidence> = {
  light: { Panel: NightPanel },
  bin: { inline: { Chart: FillChart, Legend: FillChartLegend } },
  camera: { Panel: CameraUptime },
  screen: { Panel: ScreenUptime },
};

function viewFor(lines: InvoiceLine[]): ServiceEvidence | null {
  const kind = lines[0]?.evidence.kind;
  return kind ? VIEWS[kind] : null;
}

/** The evidence panel of an invoice. Renders nothing for a service whose evidence lives in the lines table. */
export function EvidenceView({ lines, animate = false }: { lines: InvoiceLine[]; animate?: boolean }) {
  const Panel = viewFor(lines)?.Panel;
  return Panel ? <Panel lines={sortLines(lines)} animate={animate} /> : null;
}

/** The per-line chart of an invoice, for the lines table. Null for a service that uses a panel. */
export function inlineEvidence(lines: InvoiceLine[]): ServiceEvidence["inline"] | null {
  return viewFor(lines)?.inline ?? null;
}
