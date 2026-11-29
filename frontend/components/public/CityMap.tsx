"use client";

import "leaflet/dist/leaflet.css";
import type { CircleMarkerOptions, LayerGroup, Map as LeafletMap } from "leaflet";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DeviceGlyph, serviceColor, type DeviceStatus } from "@/components/DeviceGlyph";
import { api } from "@/lib/api";
import type { CityDevice, CityDeviceState, ServiceType } from "@/lib/api/types";
import { usePolling } from "@/lib/usePolling";

type Leaflet = typeof import("leaflet");

interface MapView {
  L: Leaflet;
  map: LeafletMap;
  /** The device markers: emptied and refilled when the devices or the filters change. */
  layer: LayerGroup;
}

const SERVICES: ServiceType[] = ["lighting", "waste", "camera", "info_screen"];
/** Also the drawing order: a device that is not working is never hidden under one that is. */
const STATES: CityDeviceState[] = ["active", "silent", "faulty"];
const GLYPH: Record<CityDeviceState, DeviceStatus> = { active: "working", faulty: "not_working", silent: "no_data" };

/** The centre of Nicosia, shown until the devices arrive and the map fits them. */
const NICOSIA: [number, number] = [35.1676, 33.3636];
const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
/** The devices change when the backend takes a new snapshot, every few minutes: no need to ask more often. */
const POLL_MS = 60_000;

/** A CSS colour expression (a token, a color-mix) as the plain colour a canvas can draw. */
function resolveColor(host: HTMLElement, expression: string): string {
  const probe = document.createElement("span");
  probe.style.color = expression;
  host.appendChild(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}

/** The same language as the glyphs: filled = working, outline = not working, dashed = no data. */
function markerStyle(state: CityDeviceState, color: string, silent: string): CircleMarkerOptions {
  if (state === "active") return { radius: 4, stroke: false, fillColor: color, fillOpacity: 0.95 };
  if (state === "faulty") return { radius: 5, color, weight: 2, fill: false };
  return { radius: 5, color: silent, weight: 2, dashArray: "3 3", fill: false };
}

function all<K extends string>(keys: K[]): Record<K, boolean> {
  return Object.fromEntries(keys.map((key) => [key, true])) as Record<K, boolean>;
}

/** One filter chip: pressed = shown on the map. */
function Chip({ pressed, onToggle, count, children }: { pressed: boolean; onToggle: () => void; count: number; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onToggle}
      className={`flex items-center gap-2 rounded-md border px-2.5 py-1 text-xs font-semibold ${
        pressed ? "border-paper/40 bg-paper/10 text-paper" : "border-paper/15 text-paper/50 hover:text-paper/80"
      }`}
    >
      {children}
      <span className="font-normal tabular-nums">{count}</span>
    </button>
  );
}

/**
 * The city's sensors on a street map: one mark per device, where the platform says it is.
 * Colour = service, fill = state, as in the grids above. Draws nothing until the platform
 * has given positions; a device without one is counted under the map, never placed by guess.
 */
export function CityMap() {
  const t = useTranslations("public.map");
  const ts = useTranslations("services");
  const { data } = usePolling("city-devices", () => api.getCityDevices(), POLL_MS);
  const box = useRef<HTMLDivElement>(null);
  const fitted = useRef(false);
  const [view, setView] = useState<MapView | null>(null);
  const [services, setServices] = useState(() => all(SERVICES));
  const [states, setStates] = useState(() => all(STATES));
  const devices = data?.devices;
  const hasDevices = devices !== undefined && devices.length > 0;

  // Leaflet needs the browser: it is loaded when the map is first shown, not with the page.
  useEffect(() => {
    if (!hasDevices) return;
    let cancelled = false;
    let map: LeafletMap | null = null;
    void import("leaflet").then((L) => {
      if (cancelled || !box.current) return;
      // The page scrolls with the wheel; the map zooms with its buttons, a pinch or a double click.
      map = L.map(box.current, { scrollWheelZoom: false, preferCanvas: true, zoomSnap: 0.5 }).setView(NICOSIA, 14);
      map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
      L.tileLayer(TILES, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(map);
      setView({ L, map, layer: L.layerGroup().addTo(map) });
    });
    return () => {
      cancelled = true;
      fitted.current = false;
      map?.remove();
      setView(null);
    };
  }, [hasDevices]);

  useEffect(() => {
    if (!view || !devices || !box.current) return;
    const { L, map, layer } = view;
    const host = box.current;
    const silent = resolveColor(host, "var(--color-silent)");
    const colors = Object.fromEntries(SERVICES.map((service) => [service, resolveColor(host, serviceColor(service))])) as Record<ServiceType, string>;
    layer.clearLayers();
    const shown = devices
      .filter((device) => services[device.service_type] && states[device.state])
      .sort((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state));
    for (const device of shown) {
      const marker = L.circleMarker([device.lat, device.lon], markerStyle(device.state, colors[device.service_type], silent));
      // The label is built as text, never as HTML: a device name comes from the platform.
      marker.bindTooltip(
        () => {
          const label = document.createElement("span");
          label.textContent = t("device", { id: device.id, service: ts(`${device.service_type}.devices`), state: t(`state.${device.state}`) });
          return label;
        },
        { direction: "top", offset: [0, -6] },
      );
      // A tap has no hover: it opens the same label.
      marker.on("click", () => marker.openTooltip());
      marker.addTo(layer);
    }
    if (!fitted.current && devices.length > 0) {
      map.fitBounds(L.latLngBounds(devices.map((device) => [device.lat, device.lon] as [number, number])), { padding: [24, 24] });
      fitted.current = true;
    }
  }, [view, devices, services, states, t, ts]);

  if (!data || !devices || !hasDevices) return null;

  const count = (test: (device: CityDevice) => boolean) => devices.filter(test).length;
  // Only the services that have devices on the map get a chip.
  const present = SERVICES.filter((service) => devices.some((device) => device.service_type === service));

  return (
    <section aria-labelledby="city-map-title" className="mt-7 border-t border-paper/15 pt-6">
      <h2 id="city-map-title" className="text-sm font-semibold text-paper">
        {t("title")}
      </h2>
      <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2">
        <div role="group" aria-label={t("filterServices")} className="flex flex-wrap gap-2">
          {present.map((service) => (
            <Chip
              key={service}
              pressed={services[service]}
              onToggle={() => setServices({ ...services, [service]: !services[service] })}
              count={count((device) => device.service_type === service)}
            >
              <DeviceGlyph service={service} status="working" size={10} />
              {ts(`${service}.devices`)}
            </Chip>
          ))}
        </div>
        <div role="group" aria-label={t("filterStates")} className="flex flex-wrap gap-2">
          {(["active", "faulty", "silent"] satisfies CityDeviceState[]).map((state) => (
            <Chip
              key={state}
              pressed={states[state]}
              onToggle={() => setStates({ ...states, [state]: !states[state] })}
              count={count((device) => device.state === state)}
            >
              <DeviceGlyph service="lighting" status={GLYPH[state]} size={10} color="var(--color-paper)" />
              {t(`state.${state}`)}
            </Chip>
          ))}
        </div>
      </div>
      <div ref={box} role="region" aria-label={t("label")} className="city-map isolate z-0 mt-3 h-[26rem] w-full overflow-hidden rounded-xl sm:h-[30rem]" />
      {data.unlocated > 0 && <p className="mt-2 text-xs text-paper/75">{t("unlocated", { count: data.unlocated })}</p>}
    </section>
  );
}
