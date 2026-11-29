"use client";

import "leaflet/dist/leaflet.css";
import type { CircleMarkerOptions, LatLngBounds, LayerGroup, Map as LeafletMap } from "leaflet";
import { ChevronDown, LocateFixed, Map as MapIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DeviceGlyph, serviceColor, type DeviceStatus } from "@/components/DeviceGlyph";
import { api } from "@/lib/api";
import type { CityDevice, CityDeviceState, ServiceType } from "@/lib/api/types";
import { usePolling } from "@/lib/usePolling";

type Leaflet = typeof import("leaflet");

/**
 * Which devices the map is about. The API decides what a session may see; this only picks the words.
 * - city: every device of the platform (the officer).
 * - own: the devices the contractor's invoices name that are not working (the contractor).
 */
export type CityMapView = "city" | "own";

interface MapView {
  L: Leaflet;
  map: LeafletMap;
  /** The device markers: emptied and refilled when the devices or the filters change. */
  layer: LayerGroup;
}

/** Where the browser says the user is. It is drawn on the map and never leaves the browser. */
interface Position {
  lat: number;
  lon: number;
  /** How far off the position may be, in metres. */
  accuracy: number;
}

const SERVICES: ServiceType[] = ["lighting", "waste", "camera", "info_screen"];
/** Also the drawing order: a device that is not working is never hidden under one that is. */
const STATES: CityDeviceState[] = ["active", "silent", "faulty"];
/** The order of the state chips: as the legend reads. */
const STATE_CHIPS: CityDeviceState[] = ["active", "faulty", "silent"];
const GLYPH: Record<CityDeviceState, DeviceStatus> = { active: "working", faulty: "not_working", silent: "no_data" };

/** The centre of Nicosia, shown until the devices arrive and the map fits them. */
const NICOSIA: [number, number] = [35.1676, 33.3636];
const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
/** The devices change when the backend takes a new snapshot, every few minutes: no need to ask more often. */
const POLL_MS = 60_000;
/** The first view shows every device; one or two devices still get their streets around them, not a rooftop. */
const FIT = { padding: [24, 24] as [number, number], maxZoom: 16 };
/** Zoom levels per pixel of a touchpad pinch: a full pinch is two or three levels. */
const PINCH_ZOOM_PER_PIXEL = 0.02;
/** A wheel that reports lines, not pixels (a mouse wheel in Firefox): about this many pixels a line. */
const LINE_PX = 33;
/** The closest the map goes when it moves to the user: a few streets around them. */
const YOU_ZOOM = 16;
/** A user within this many metres of the devices is brought into the first view. */
const NEARBY_M = 3000;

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

/** The area the devices cover. */
function areaOf(L: Leaflet, devices: CityDevice[]): LatLngBounds {
  return L.latLngBounds(devices.map((device) => [device.lat, device.lon] as [number, number]));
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
 * The opened map, inside a night panel: one mark per device, where the platform says it is,
 * and the user's own position when their browser gives it (a white dot, without a label).
 * Colour = service, fill = state, as in the glyphs of the invoice lines. A device without
 * a position is counted under the map, never placed by guess.
 */
function CityMapPanel({ scope }: { scope: CityMapView }) {
  const t = useTranslations("map");
  const ts = useTranslations("services");
  const tc = useTranslations("common");
  const { data, error } = usePolling(`city-devices-${scope}`, () => api.getCityDevices(), POLL_MS);
  const box = useRef<HTMLDivElement>(null);
  /** The first view has been fitted to the devices. */
  const fitted = useRef(false);
  /** The first view has been checked against the user's position. */
  const placed = useRef(false);
  /** The user asked to be shown where they are before the browser had answered. */
  const wanted = useRef(false);
  const [view, setView] = useState<MapView | null>(null);
  const [services, setServices] = useState(() => all(SERVICES));
  const [states, setStates] = useState(() => all(STATES));
  const [you, setYou] = useState<Position | null>(null);
  /** The user asked where they are and the browser cannot or may not say. */
  const [unknown, setUnknown] = useState(false);
  const devices = data?.devices;
  const hasDevices = devices !== undefined && devices.length > 0;

  // Leaflet needs the browser: it is loaded when the map is first shown, not with the page.
  useEffect(() => {
    const host = box.current;
    if (!hasDevices || !host) return;
    let cancelled = false;
    let map: LeafletMap | null = null;
    // A touchpad pinch reaches the page as a wheel event with the Ctrl flag, and the browser
    // answers it by zooming the whole page. Over the map it zooms the map, around the pointer.
    // A plain two-finger scroll is left alone: it scrolls the page past the map.
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey || !map) return;
      event.preventDefault();
      const pixels = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? event.deltaY : event.deltaY * LINE_PX;
      const step = Math.max(-1, Math.min(1, -pixels * PINCH_ZOOM_PER_PIXEL));
      map.setZoomAround(map.mouseEventToContainerPoint(event), map.getZoom() + step, { animate: false });
    };
    host.addEventListener("wheel", onWheel, { passive: false });
    void import("leaflet").then((L) => {
      if (cancelled) return;
      // No zoom snapping: a pinch moves the zoom by fractions of a level, and they must not be rounded away.
      map = L.map(host, { scrollWheelZoom: false, preferCanvas: true, zoomSnap: 0 }).setView(NICOSIA, 14);
      map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
      L.tileLayer(TILES, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(map);
      setView({ L, map, layer: L.layerGroup().addTo(map) });
    });
    return () => {
      cancelled = true;
      host.removeEventListener("wheel", onWheel);
      fitted.current = false;
      placed.current = false;
      map?.remove();
      setView(null);
    };
  }, [hasDevices]);

  // The devices, redrawn when they or the filters change.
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
      marker.bindTooltip(
        () => {
          // The label is built as text, never as HTML: a device name comes from the platform.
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
      map.fitBounds(areaOf(L, devices), FIT);
      fitted.current = true;
    }
  }, [view, devices, services, states, t, ts]);

  // The user's position, followed while the map is open. The browser asks them first.
  useEffect(() => {
    if (!view || !("geolocation" in navigator)) return;
    const watch = navigator.geolocation.watchPosition(
      ({ coords }) => {
        setYou({ lat: coords.latitude, lon: coords.longitude, accuracy: coords.accuracy });
        setUnknown(false);
      },
      () => {
        // Said only to a user who asked: one who merely opened the map is not told what they did not ask.
        if (wanted.current) setUnknown(true);
      },
      { enableHighAccuracy: true, maximumAge: 30_000 },
    );
    return () => navigator.geolocation.clearWatch(watch);
  }, [view]);

  // The mark of the user: a white dot above the devices, with the circle the position may be
  // off by. No label and nothing to press: the dot is not a device.
  useEffect(() => {
    if (!view || !you || !box.current) return;
    const { L, map } = view;
    const at: [number, number] = [you.lat, you.lon];
    const mark = L.marker(at, { icon: L.divIcon({ className: "city-map-you", iconSize: [14, 14] }), interactive: false, keyboard: false, zIndexOffset: 1000 });
    const circle = L.circle(at, {
      radius: you.accuracy,
      interactive: false,
      stroke: false,
      fillColor: resolveColor(box.current, "var(--color-paper)"),
      fillOpacity: 0.1,
    });
    const group = L.layerGroup([circle, mark]).addTo(map);
    return () => {
      group.remove();
    };
  }, [view, you]);

  // Where the view goes when the position arrives: to the user if they asked for it;
  // otherwise, once, wide enough to include a user who is next to the devices. A user far
  // from them keeps the view of the devices and can move to themselves with the button.
  useEffect(() => {
    if (!view || !you || !devices || devices.length === 0) return;
    const { L, map } = view;
    const at = L.latLng(you.lat, you.lon);
    if (wanted.current) {
      wanted.current = false;
      placed.current = true;
      map.flyTo(at, Math.max(map.getZoom(), YOU_ZOOM));
      return;
    }
    if (placed.current) return;
    placed.current = true;
    const area = areaOf(L, devices);
    // Measured from the edge of the area, roughly: its centre, less half its diagonal.
    const reach = area.getNorthEast().distanceTo(area.getSouthWest()) / 2 + NEARBY_M;
    if (!area.contains(at) && at.distanceTo(area.getCenter()) <= reach) map.fitBounds(area.extend(at), FIT);
  }, [view, you, devices]);

  if (!data) return <p role="status">{error ? t("unavailable") : tc("loading")}</p>;
  if (!devices || !hasDevices) {
    return (
      <p role="status">
        {t(`${scope}.empty`)}
        {data.unlocated > 0 && <> {t("unlocated", { count: data.unlocated })}</>}
      </p>
    );
  }

  const count = (test: (device: CityDevice) => boolean) => devices.filter(test).length;
  // Only the services and the states that have devices on this map get a chip.
  const presentServices = SERVICES.filter((service) => devices.some((device) => device.service_type === service));
  const presentStates = STATE_CHIPS.filter((state) => devices.some((device) => device.state === state));

  const showYou = () => {
    if (!view) return;
    if (you) {
      view.map.flyTo([you.lat, you.lon], Math.max(view.map.getZoom(), YOU_ZOOM));
      return;
    }
    // The position has not arrived: move there when it does, or say that it did not.
    wanted.current = true;
    if (!("geolocation" in navigator)) return setUnknown(true);
    navigator.geolocation.getCurrentPosition(
      () => undefined, // The watch above receives the same position and moves the map.
      () => setUnknown(true),
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  };

  return (
    <>
      {scope === "own" && <p className="mb-3">{t("own.note")}</p>}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <div role="group" aria-label={t("filterServices")} className="flex flex-wrap gap-2">
          {presentServices.map((service) => (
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
          {presentStates.map((state) => (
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
      <div className="relative mt-3">
        <div ref={box} role="region" aria-label={t(`${scope}.label`)} className="city-map isolate z-0 h-[26rem] w-full overflow-hidden rounded-lg sm:h-[30rem]" />
        <button
          type="button"
          onClick={showYou}
          aria-label={t("locate")}
          className="absolute right-2.5 top-2.5 z-10 flex h-9 w-9 items-center justify-center rounded-md border border-paper/20 bg-night text-paper hover:border-paper/50"
        >
          <LocateFixed className="h-4 w-4" aria-hidden />
        </button>
      </div>
      {unknown && (
        <p role="status" className="mt-2 text-xs">
          {t("locationUnknown")}
        </p>
      )}
      {data.unlocated > 0 && <p className="mt-2 text-xs">{t("unlocated", { count: data.unlocated })}</p>}
    </>
  );
}

/**
 * The devices of the city platform on a street map, behind a button: a workspace opens
 * without the map, and nothing of it (the map library, the devices, the street tiles) is
 * loaded until it is opened. The officer sees every device; the contractor, their own
 * that are not working.
 */
export function CityMap({ view }: { view: CityMapView }) {
  const t = useTranslations("map");
  const [open, setOpen] = useState(false);
  const panel = `city-map-${view}`;
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen(!open)}
        className="inline-flex items-center gap-2 rounded-md border border-ink/15 bg-paper px-3.5 py-2 text-sm font-semibold text-ink hover:bg-limestone"
      >
        <MapIcon className="h-4 w-4" aria-hidden />
        {open ? t("hide") : t(`${view}.show`)}
        <ChevronDown className={`h-4 w-4 ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      <div id={panel}>
        {open && (
          <div className="mt-3 rounded-xl bg-night p-4 text-sm text-paper/80">
            <CityMapPanel scope={view} />
          </div>
        )}
      </div>
    </div>
  );
}
