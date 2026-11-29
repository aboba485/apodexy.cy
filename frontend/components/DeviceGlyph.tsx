import type { CSSProperties } from "react";
import type { ServiceType } from "@/lib/api/types";

/** Whether the device is doing its job. */
export type DeviceStatus = "working" | "not_working" | "no_data";

const SHAPE: Record<ServiceType, { shape: "circle" | "square" | "diamond" | "rect"; color: string }> = {
  lighting: { shape: "circle", color: "var(--color-lamp)" },
  waste: { shape: "square", color: "var(--color-waste)" },
  camera: { shape: "diamond", color: "var(--color-signal)" },
  info_screen: { shape: "rect", color: "var(--color-signal)" },
};

/** The colour of a service's devices, as a CSS expression: the map draws its marks in it. */
export function serviceColor(service: ServiceType): string {
  return SHAPE[service].color;
}

const FILL: Record<DeviceStatus, "solid" | "outline" | "dashed"> = {
  working: "solid",
  not_working: "outline",
  no_data: "dashed",
};

interface Props {
  /** Shape: which service the device belongs to. */
  service: ServiceType;
  /** Fill: working = filled, not working = outline, no data = dashed. */
  status: DeviceStatus;
  /** Height in px. */
  size?: number;
  /** Overrides the service colour, for paper surfaces where the verdict carries the colour. */
  color?: string;
}

/** One device as a glyph. Shape = service, fill = status. Decorative: the group carries the label. */
export function DeviceGlyph({ service, status, size = 12, color }: Props) {
  const spec = SHAPE[service];
  const fill = FILL[status];
  const style = { "--dot": `${size}px`, "--glyph": color ?? spec.color } as CSSProperties;
  // Glow only on a street light that is lit, on the night colour: the lamp is the one thing that glows.
  const glow = service === "lighting" && fill === "solid" && !color;
  return (
    <span
      className="device"
      data-shape={spec.shape}
      data-fill={fill}
      data-glow={glow ? "" : undefined}
      style={style}
      aria-hidden
    />
  );
}
