/**
 * Deterministic mock data. Same output on every run: all "randomness" comes
 * from a PRNG seeded with the device ID. All figures are illustrative.
 */

import type {
  CityDevice,
  CityDeviceState,
  CityServiceStatus,
  SessionRole,
  SessionUser,
  Evidence,
  EvidenceKind,
  Invoice,
  InvoiceEvent,
  InvoiceLine,
  NightReading,
  Party,
  Reading,
  ServiceType,
  UptimeDay,
  Verdict,
  VerdictCounts,
} from "../types";
import { addDays } from "../../format";
import { add, cents, type Cents } from "../../money";

const HOUR = 3_600_000;

export const CONTRACTOR_LIGHTING: Party = {
  id: "ctr-lighting",
  name: "Apodeixi Demo Lighting Services Ltd",
};
export const CONTRACTOR_WASTE: Party = {
  id: "ctr-waste",
  name: "Nicosia Waste Services Ltd",
};
export const CONTRACTOR_SIGNAGE: Party = {
  id: "ctr-signage",
  name: "Ledra Digital Displays Ltd",
};
export const CONTRACTOR_SECURITY: Party = {
  id: "ctr-security",
  name: "Nicosia Security Systems Ltd",
};
export const CUSTOMER: Party = { id: "nicosia", name: "Nicosia Municipality", names: { el: "Δήμος Λευκωσίας" } };

/** Current state of the devices of each service on the city platform (static, for the public page). */
export const CITY_STATUS: CityServiceStatus[] = [
  { service_type: "lighting", total: 240, active: 214, faulty: 3, silent: 23 },
  { service_type: "waste", total: 139, active: 92, faulty: 0, silent: 47 },
  { service_type: "camera", total: 31, active: 31, faulty: 0, silent: 0 },
  { service_type: "info_screen", total: 15, active: 15, faulty: 0, silent: 0 },
];
/** How far from the centre of Nicosia the mock scatters each service's devices, in degrees. */
const MOCK_SPREAD: Record<ServiceType, number> = { lighting: 0.006, waste: 0.03, camera: 0.011, info_screen: 0.009 };
const MOCK_PREFIX: Record<ServiceType, string> = { lighting: "YL", waste: "YW", camera: "CAM", info_screen: "INFO" };

/**
 * The lamps the seed invoices call dark or without data are the ones the map shows so: each
 * trades its name with a generated lamp of that state, and the counts stay those of CITY_STATUS.
 */
const MOCK_RENAMED = new Map([
  ["YL1215", "YL1094"],
  ["YL1216", "YL1095"],
  ["YL1217", "YL1099"],
  ["YL1218", "YL1141"],
]);
for (const [generated, invoiced] of [...MOCK_RENAMED]) MOCK_RENAMED.set(invoiced, generated);

/**
 * A mock device for every count in CITY_STATUS, scattered around the old town of Nicosia.
 * The positions are illustrative and the same on every load; the real ones come from the platform.
 */
export function mockCityDevices(): CityDevice[] {
  let seed = 20261129;
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  };
  return CITY_STATUS.flatMap((status) => {
    const states: CityDeviceState[] = [
      ...Array<CityDeviceState>(status.active).fill("active"),
      ...Array<CityDeviceState>(status.faulty).fill("faulty"),
      ...Array<CityDeviceState>(status.silent).fill("silent"),
    ];
    const spread = MOCK_SPREAD[status.service_type];
    const name = (i: number) => `${MOCK_PREFIX[status.service_type]}${1001 + i}`;
    return states.map((state, i) => ({
      id: MOCK_RENAMED.get(name(i)) ?? name(i),
      service_type: status.service_type,
      // The sum of two draws clusters the devices towards the centre, as in a city.
      lat: 35.1676 + (random() + random() - 1) * spread * 0.7,
      lon: 33.3636 + (random() + random() - 1) * spread,
      state,
    }));
  });
}

/** The bank that finances approved invoices. */
export const BANK: Party = { id: "boc", name: "Bank of Cyprus", names: { el: "Τράπεζα Κύπρου" } };

/**
 * Mock sign-in accounts: one officer of the municipality and one person at the demo
 * contractor. Test values for the mock data layer only; the real backend has its own accounts.
 */
export interface MockAccount extends SessionUser {
  password: string;
  role: SessionRole;
  organisation: Party;
}

export const MOCK_ACCOUNTS: MockAccount[] = [
  {
    id: "usr-officer",
    name: "Eleni Georgiou",
    email: "officer@demo.apodeixi.test",
    password: "demo-officer",
    role: "officer",
    organisation: CUSTOMER,
  },
  {
    id: "usr-contractor",
    name: "Andreas Christou",
    email: "contractor@demo.apodeixi.test",
    password: "demo-contractor",
    role: "contractor",
    organisation: CONTRACTOR_LIGHTING,
  },
];
export const OFFICER_NAME = "Eleni Georgiou, Finance Officer";
export const AGENT_NAME = "Apodeixi agent";

export const ADVANCE_RATE = 0.95;
export const FEE_RATE = 0.01;

/** Contract prices per job. */
const PRICE: Record<"lightRepair" | "binCollection" | "uptimePeriod", Cents> = {
  lightRepair: cents(8500),
  binCollection: cents(1800),
  uptimePeriod: cents(4500),
};

/** Nicosia wall-clock time to ms UTC (UTC+3 in summer time, UTC+2 otherwise; 2026 dates). */
function nic(y: number, m: number, d: number, h = 0, min = 0): number {
  const summer = (m > 3 && m < 10) || (m === 3 && d >= 29) || (m === 10 && d < 25);
  return Date.UTC(y, m - 1, d, h - (summer ? 3 : 2), min);
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function ymd(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function parseYmd(day: string): [number, number, number] {
  const [y, m, d] = day.split("-").map(Number);
  return [y, m, d];
}

/** Every date from `first` to `last`, inclusive. */
function dayRange(first: string, last: string): string[] {
  const days: string[] = [];
  for (let day = first; day <= last; day = addDays(day, 1)) days.push(day);
  return days;
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Small seeded PRNG (mulberry32). */
function prng(seed: string): () => number {
  let a = hash(seed);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

// ---------------------------------------------------------------- evidence

/** Typical draw of a working lamp, by lamp model. */
const LAMP_WATTS = [54, 58, 60, 62, 82];
const NIGHTS_BEFORE_CUTOFF = 5;

interface LightSpec {
  device: string;
  verdict: Verdict;
  /** One night with no connection before the repair (drawn grey). */
  lostNight?: boolean;
}

/**
 * Street lights are off by day by design, so the evidence is one entry per night:
 * from 5 nights before the repair cutoff up to the night before verification.
 */
function lightEvidence(spec: LightSpec, periodEnd: string, verifiedDay: string): Evidence {
  const [ey, em, ed] = parseYmd(addDays(periodEnd, 1));
  const cutoff = nic(ey, em, ed);
  const dates = dayRange(addDays(periodEnd, 1 - NIGHTS_BEFORE_CUTOFF), addDays(verifiedDay, -1));
  const base = { kind: "light" as const, cutoff, days: [], readings: [], pickups: [] };

  if (spec.verdict === "no_data") {
    // Like the real YL1508: silent since 19 Feb 2026, its last value is stale.
    return {
      ...base,
      nights: dates.map((night): NightReading => ({ night, state: "no_data" })),
      last_data_ts: 1771476557889,
      latest_value: "last_lamp_status = False",
      verifiable: true,
      platform_state: null,
    };
  }

  const rnd = prng(spec.device);
  const nominal = LAMP_WATTS[Math.floor(rnd() * LAMP_WATTS.length)];
  const standby = 4.1 + rnd() * 0.2; // a dead lamp still draws about 4 W
  // A confirmed lamp is dark for the first 1-4 nights, then lit from the repair on.
  const darkNights = spec.verdict === "confirmed" ? 1 + Math.floor(rnd() * 4) : dates.length;
  const lostIndex = spec.lostNight ? Math.floor(rnd() * darkNights) : -1;

  const nights: NightReading[] = dates.map((night, i) => {
    if (i === lostIndex) return { night, state: "no_data" };
    const lit = i >= darkNights;
    const watts = round1((lit ? nominal : standby) + (rnd() - 0.5) * (lit ? 0.6 : 0.2));
    return { night, state: lit ? "lit" : "dark", watts };
  });

  // The last message comes at dawn after the last night.
  const [vy, vm, vd] = parseYmd(verifiedDay);
  const lastTs = nic(vy, vm, vd, 5, 44 + Math.floor(rnd() * 10));
  const last = nights[nights.length - 1];
  const dead = spec.verdict === "not_confirmed";
  return {
    ...base,
    nights,
    last_data_ts: lastTs,
    // A dead lamp keeps claiming it is lit: the low power draw and the platform state give it away.
    latest_value: `last_lamp_status = True, ${last.watts} W`,
    verifiable: true,
    platform_state: dead ? "Offline" : "Dimmed",
  };
}

interface BinSpec {
  device: string;
  /** Pickup time (ms) and levels, or null when no pickup happened. */
  pickup: { at: number; before: number; after: number } | null;
}

function binEvidence(
  spec: BinSpec,
  windowStart: number,
  windowEnd: number,
  cutoff: number,
): Evidence {
  const rnd = prng(spec.device);
  const ratePerHour = (5 + rnd() * 2.5) / 24; // about 5 to 7.5 points a day
  const readings: Reading[] = [];
  const step = 6 * HOUR;
  if (spec.pickup) {
    const { at, before, after } = spec.pickup;
    for (let t = windowStart + HOUR; t <= windowEnd - HOUR; t += step) {
      const level =
        t < at
          ? before - ((at - t) * ratePerHour) / HOUR
          : after + ((t - at) * ratePerHour) / HOUR;
      readings.push({ ts: t, value: Math.max(2, Math.min(100, Math.round(level))) });
    }
    // The readings around the pickup carry the exact before / after levels.
    readings.push({ ts: at - 60_000, value: before });
    readings.push({ ts: at, value: after });
    readings.sort((a, b) => a.ts - b.ts);
  } else {
    const startLevel = 38 + Math.round(rnd() * 10);
    for (let t = windowStart + HOUR; t <= windowEnd - HOUR; t += step) {
      const level = startLevel + ((t - windowStart) * ratePerHour) / HOUR;
      readings.push({ ts: t, value: Math.min(100, Math.round(level)) });
    }
  }
  const last = readings[readings.length - 1];
  return {
    kind: "bin",
    cutoff,
    nights: [],
    days: [],
    readings,
    pickups: spec.pickup
      ? [{ ts: spec.pickup.at, level_before: spec.pickup.before, level_after: spec.pickup.after }]
      : [],
    last_data_ts: last.ts,
    latest_value: `level = ${last.value}`,
    verifiable: true,
    platform_state: null,
  };
}

type UptimeKind = Extract<EvidenceKind, "camera" | "screen">;

interface UptimeSpec {
  device: string;
  /** Days of the period (1 = the first day) on which the device was offline. */
  offlineDays?: number[];
}

/** Cameras and info screens: one entry per day of the period. */
function uptimeEvidence(kind: UptimeKind, spec: UptimeSpec, periodStart: string, periodEnd: string): Evidence {
  const [ey, em, ed] = parseYmd(addDays(periodEnd, 1));
  const offline = new Set(spec.offlineDays ?? []);
  const days: UptimeDay[] = dayRange(periodStart, periodEnd).map((day, i) => ({
    day,
    state: offline.has(i + 1) ? "offline" : "online",
  }));
  const down = offline.has(days.length);
  // The city platform reports cameras as connected or not, info screens as healthy or not.
  const up = kind === "camera" ? "CONNECTED" : "HEALTHY";
  const lost = kind === "camera" ? "DISCONNECTED" : "UNREACHABLE";
  return {
    kind,
    cutoff: nic(ey, em, ed),
    nights: [],
    days,
    readings: [],
    pickups: [],
    last_data_ts: nic(ey, em, ed, 8, 5),
    latest_value: `state = ${down ? lost : up}`,
    verifiable: true,
    platform_state: down ? "Offline" : kind === "camera" ? "Connected" : "Healthy",
  };
}

// ---------------------------------------------------------------- invoices

function countVerdicts(lines: InvoiceLine[]): VerdictCounts {
  const counts: VerdictCounts = { confirmed: 0, not_confirmed: 0, no_data: 0 };
  for (const line of lines) counts[line.verdict] += 1;
  return counts;
}

interface InvoiceSpec {
  number: string;
  contractor: Party;
  contractNumber: string;
  serviceType: ServiceType;
  periodStart: string;
  periodEnd: string;
  receivedAt: number;
  lines: InvoiceLine[];
  summary: string;
  /** Decisions that already happened before the demo starts. */
  history?: {
    rejected?: { at: number; reason: string };
    paid?: { approvedAt: number; paidAt: number };
  };
}

function makeInvoice(spec: InvoiceSpec): Invoice {
  const amount = add(...spec.lines.map((l) => l.amount));
  const verified = add(...spec.lines.filter((l) => l.verdict === "confirmed").map((l) => l.amount));
  const counts = countVerdicts(spec.lines);
  const id = spec.number.toLowerCase();
  const verifiedAt = spec.receivedAt + 70_000;

  const events: InvoiceEvent[] = [
    { id: `${id}-received`, ts: iso(spec.receivedAt), type: "received", actor: "Jinius", amount, note: null },
    {
      id: `${id}-verified`,
      ts: iso(verifiedAt),
      type: "verified",
      actor: AGENT_NAME,
      amount: verified,
      note: null,
    },
  ];

  const invoice: Invoice = {
    id,
    number: spec.number,
    contractor: spec.contractor,
    customer: CUSTOMER,
    contract_number: spec.contractNumber,
    service_type: spec.serviceType,
    period_start: spec.periodStart,
    period_end: spec.periodEnd,
    received_at: iso(spec.receivedAt),
    amount,
    verified_amount: verified,
    verification_status: verified === amount ? "fully_verified" : "needs_review",
    status: "verified",
    line_counts: counts,
    approved_amount: null,
    note: null,
    rejection_reason: null,
    decided_by: null,
    decided_at: null,
    financing: null,
    payment_pending: false,
    payment: null,
    summary: spec.summary,
    summary_source: "ai",
    lines: spec.lines,
    events,
  };

  const rejected = spec.history?.rejected;
  if (rejected) {
    invoice.status = "rejected";
    invoice.rejection_reason = rejected.reason;
    invoice.decided_by = OFFICER_NAME;
    invoice.decided_at = iso(rejected.at);
    events.push({
      id: `${id}-rejected`,
      ts: iso(rejected.at),
      type: "rejected",
      actor: OFFICER_NAME,
      amount: null,
      note: rejected.reason,
    });
  }

  const paid = spec.history?.paid;
  if (paid) {
    invoice.status = "paid";
    invoice.approved_amount = verified;
    invoice.decided_by = OFFICER_NAME;
    invoice.decided_at = iso(paid.approvedAt);
    invoice.payment = {
      amount: verified,
      paid_at: iso(paid.paidAt),
      payee: "contractor",
      payee_name: spec.contractor.name,
      reference: paymentReference(spec.number, paid.paidAt),
    };
    events.push(
      { id: `${id}-approved`, ts: iso(paid.approvedAt), type: "approved", actor: OFFICER_NAME, amount: verified, note: null },
      { id: `${id}-paid`, ts: iso(paid.paidAt), type: "paid", actor: OFFICER_NAME, amount: verified, note: null },
    );
  }
  return invoice;
}

export function paymentReference(invoiceNumber: string, atMs: number): string {
  const day = new Date(atMs).toISOString().slice(0, 10).replace(/-/g, "");
  return `BOC-PAY-${day}-${invoiceNumber.slice(-4)}`;
}

export function advanceReference(invoiceNumber: string, atMs: number): string {
  const day = new Date(atMs).toISOString().slice(0, 10).replace(/-/g, "");
  return `BOC-ADV-${day}-${invoiceNumber.slice(-4)}`;
}

export function remainderReference(invoiceNumber: string, atMs: number): string {
  const day = new Date(atMs).toISOString().slice(0, 10).replace(/-/g, "");
  return `BOC-REM-${day}-${invoiceNumber.slice(-4)}`;
}

function lightLines(
  invoiceNumber: string,
  specs: LightSpec[],
  periodEnd: string,
  verifiedDay: string,
): InvoiceLine[] {
  return specs.map((spec, i) => ({
    id: `${invoiceNumber.toLowerCase()}-${i + 1}`,
    device_id: spec.device,
    description: "Street light repair",
    quantity: 1,
    unit_price: PRICE.lightRepair,
    amount: PRICE.lightRepair,
    verdict: spec.verdict,
    reason: null,
    evidence: lightEvidence(spec, periodEnd, verifiedDay),
  }));
}

function binLines(
  invoiceNumber: string,
  specs: BinSpec[],
  windowStart: number,
  windowEnd: number,
  cutoff: number,
): InvoiceLine[] {
  return specs.map((spec, i) => ({
    id: `${invoiceNumber.toLowerCase()}-${i + 1}`,
    device_id: spec.device,
    description: "Bin collection",
    quantity: 1,
    unit_price: PRICE.binCollection,
    amount: PRICE.binCollection,
    verdict: spec.pickup ? "confirmed" : "not_confirmed",
    reason: null,
    evidence: binEvidence(spec, windowStart, windowEnd, cutoff),
  }));
}

/** Illustrative service level for cameras and info screens: offline on at most one day of the period. */
const UPTIME_ALLOWANCE_DAYS = 1;

function uptimeLines(
  invoiceNumber: string,
  kind: UptimeKind,
  description: string,
  specs: UptimeSpec[],
  periodStart: string,
  periodEnd: string,
): InvoiceLine[] {
  return specs.map((spec, i) => ({
    id: `${invoiceNumber.toLowerCase()}-${i + 1}`,
    device_id: spec.device,
    description,
    quantity: 1,
    unit_price: PRICE.uptimePeriod,
    amount: PRICE.uptimePeriod,
    verdict: (spec.offlineDays?.length ?? 0) > UPTIME_ALLOWANCE_DAYS ? "not_confirmed" : "confirmed",
    reason: null,
    evidence: uptimeEvidence(kind, spec, periodStart, periodEnd),
  }));
}

const BINS = [
  "YW1394", "YW118", "YW1201", "YW1207", "YW1215", "YW1222",
  "YW1230", "YW1238", "YW1244", "YW1251", "YW1259", "YW1266",
];

const SCREENS = [
  "Eleftheria Square 1", "Ledra Street 2", "Makariou Avenue 3",
  "Old Town Hall 4", "Stasikratous 5", "Solomou Square 6",
];

/** Cameras, named as on the city platform. */
const CAMERAS = [
  "Kyriakou Matsi cam08", "Stasikratous cam18", "Ledra cam03", "Eleftheria Square cam11",
  "Makariou cam21", "Onasagorou cam05", "Solomou Square cam14", "Rigenis cam27",
];

interface WeekSpec {
  number: string;
  /** First day of the week-long period, in November 2026. */
  firstDay: number;
  receivedDay: number;
  approvedDay: number;
  paidDay: number;
  /** Bin with no collection that week. */
  missed?: string;
  /** Collections taken from real sensor data: device -> [day, hour, level before, level after]. */
  fixed?: Record<string, [number, number, number, number]>;
}

/** A paid weekly waste-collection invoice for November 2026. */
function wasteInvoice(week: WeekSpec): Invoice {
  const rnd = prng(week.number);
  const specs: BinSpec[] = BINS.map((device) => {
    if (device === week.missed) return { device, pickup: null };
    const [day, hour, before, after] = week.fixed?.[device] ?? [
      week.firstDay + 1 + Math.floor(rnd() * 5),
      6 + Math.floor(rnd() * 5),
      64 + Math.floor(rnd() * 29),
      5 + Math.floor(rnd() * 5),
    ];
    return { device, pickup: { at: nic(2026, 11, day, hour, 14), before, after } };
  });
  const lastDay = week.firstDay + 6;
  const done = specs.filter((spec) => spec.pickup).length;
  return makeInvoice({
    number: week.number,
    contractor: CONTRACTOR_WASTE,
    contractNumber: "NIC-WASTE-2026-003",
    serviceType: "waste",
    periodStart: ymd(2026, 11, week.firstDay),
    periodEnd: ymd(2026, 11, lastDay),
    receivedAt: nic(2026, 11, week.receivedDay, 8, 30),
    lines: binLines(
      week.number,
      specs,
      nic(2026, 11, week.firstDay - 1),
      nic(2026, 11, lastDay + 2),
      nic(2026, 11, lastDay + 1),
    ),
    summary: week.missed
      ? `${done} of ${specs.length} collections are confirmed by sensors. Bin ${week.missed} shows no collection in the period: its fill level kept rising.`
      : `All ${specs.length} collections are confirmed by sensors.`,
    history: {
      paid: { approvedAt: nic(2026, 11, week.approvedDay, 15, 0), paidAt: nic(2026, 11, week.paidDay, 9, 30) },
    },
  });
}

const confirmed = (device: string, lostNight?: boolean): LightSpec => ({
  device,
  verdict: "confirmed",
  lostNight,
});

export function buildSeed(): Invoice[] {
  // --- INV-2026-0042: the demo invoice. Period 1-20 Nov, 8 of 10 confirmed.
  const demo = makeInvoice({
    number: "INV-2026-0042",
    contractor: CONTRACTOR_LIGHTING,
    contractNumber: "NIC-LIGHT-2026-001",
    serviceType: "lighting",
    periodStart: ymd(2026, 11, 1),
    periodEnd: ymd(2026, 11, 20),
    receivedAt: nic(2026, 11, 28, 9, 12),
    lines: lightLines(
      "INV-2026-0042",
      [
        confirmed("YL1015"),
        confirmed("YL1016"),
        confirmed("YL1020", true),
        confirmed("YL1023"),
        confirmed("YL1031"),
        confirmed("YL1037"),
        confirmed("YL1040", true),
        confirmed("YL1044"),
        // Dark at night after the repair: draws about 4 W, platform reports Offline.
        { device: "YL1095", verdict: "not_confirmed" },
        { device: "YL1508", verdict: "no_data" },
      ],
      ymd(2026, 11, 20),
      ymd(2026, 11, 28),
    ),
    summary:
      "8 of 10 repairs are confirmed by sensors. Light YL1095 stays dark at night after the repair. YL1508 has sent no data since February, so the repair cannot be checked.",
  });

  // --- INV-2026-0043: fully verified, awaiting decision.
  const fullyVerified = makeInvoice({
    number: "INV-2026-0043",
    contractor: CONTRACTOR_LIGHTING,
    contractNumber: "NIC-LIGHT-2026-001",
    serviceType: "lighting",
    periodStart: ymd(2026, 11, 21),
    periodEnd: ymd(2026, 11, 25),
    receivedAt: nic(2026, 11, 28, 8, 5),
    lines: lightLines(
      "INV-2026-0043",
      ["YL1051", "YL1058", "YL1063", "YL1072", "YL1077"].map((d) => confirmed(d)),
      ymd(2026, 11, 25),
      ymd(2026, 11, 28),
    ),
    summary: "All 5 repairs are confirmed by sensors. Every lamp is lit at night after the repair.",
  });

  // --- INV-2026-0038: rejected.
  const rejected = makeInvoice({
    number: "INV-2026-0038",
    contractor: CONTRACTOR_LIGHTING,
    contractNumber: "NIC-LIGHT-2026-001",
    serviceType: "lighting",
    periodStart: ymd(2026, 11, 1),
    periodEnd: ymd(2026, 11, 10),
    receivedAt: nic(2026, 11, 13, 10, 5),
    lines: lightLines(
      "INV-2026-0038",
      [
        confirmed("YL1090"),
        { device: "YL1094", verdict: "not_confirmed" },
        { device: "YL1099", verdict: "not_confirmed" },
      ],
      ymd(2026, 11, 10),
      ymd(2026, 11, 13),
    ),
    summary:
      "1 of 3 repairs is confirmed by sensors. Lights YL1094 and YL1099 stay dark at night after the repair.",
    history: {
      rejected: {
        at: nic(2026, 11, 13, 14, 30),
        reason:
          "Two of the three lamps are still dark at night. Please finish the work and send a new invoice.",
      },
    },
  });

  // --- INV-2026-0035: paid in November (lights).
  const paidLights = makeInvoice({
    number: "INV-2026-0035",
    contractor: CONTRACTOR_LIGHTING,
    contractNumber: "NIC-LIGHT-2026-001",
    serviceType: "lighting",
    periodStart: ymd(2026, 10, 15),
    periodEnd: ymd(2026, 10, 31),
    receivedAt: nic(2026, 11, 5, 11, 20),
    lines: lightLines(
      "INV-2026-0035",
      ["YL1101", "YL1104", "YL1110", "YL1117", "YL1122", "YL1126"].map((d) => confirmed(d)),
      ymd(2026, 10, 31),
      ymd(2026, 11, 5),
    ),
    summary: "All 6 repairs are confirmed by sensors. Every lamp is lit at night after the repair.",
    history: { paid: { approvedAt: nic(2026, 11, 6, 9, 15), paidAt: nic(2026, 11, 9, 10, 0) } },
  });

  // --- INV-2026-0029: paid in October (lights), one line withheld.
  const paidOctober = makeInvoice({
    number: "INV-2026-0029",
    contractor: CONTRACTOR_LIGHTING,
    contractNumber: "NIC-LIGHT-2026-001",
    serviceType: "lighting",
    periodStart: ymd(2026, 10, 1),
    periodEnd: ymd(2026, 10, 14),
    receivedAt: nic(2026, 10, 19, 9, 45),
    lines: lightLines(
      "INV-2026-0029",
      [
        confirmed("YL1130"),
        confirmed("YL1133"),
        confirmed("YL1138"),
        { device: "YL1141", verdict: "not_confirmed" },
        confirmed("YL1146"),
        confirmed("YL1149"),
        confirmed("YL1152"),
      ],
      ymd(2026, 10, 14),
      ymd(2026, 10, 19),
    ),
    summary: "6 of 7 repairs are confirmed by sensors. Light YL1141 stays dark at night after the repair.",
    history: { paid: { approvedAt: nic(2026, 10, 20, 10, 0), paidAt: nic(2026, 10, 22, 11, 30) } },
  });

  // --- INV-2026-0040: paid in November (lights).
  const paidLightsLate = makeInvoice({
    number: "INV-2026-0040",
    contractor: CONTRACTOR_LIGHTING,
    contractNumber: "NIC-LIGHT-2026-001",
    serviceType: "lighting",
    periodStart: ymd(2026, 11, 11),
    periodEnd: ymd(2026, 11, 17),
    receivedAt: nic(2026, 11, 20, 10, 40),
    lines: lightLines(
      "INV-2026-0040",
      ["YL1160", "YL1163", "YL1167", "YL1171", "YL1182", "YL1186", "YL1189"].map((d) => confirmed(d)),
      ymd(2026, 11, 17),
      ymd(2026, 11, 20),
    ),
    summary: "All 7 repairs are confirmed by sensors. Every lamp is lit at night after the repair.",
    history: { paid: { approvedAt: nic(2026, 11, 20, 15, 20), paidAt: nic(2026, 11, 24, 10, 15) } },
  });

  // --- Waste collection, second contractor: three paid weeks in November.
  // YW1394 follows the real sensor: emptied on 4 Nov (81% to 8%) and 18 Nov (73% to 8%).
  const wasteWeek1 = wasteInvoice({
    number: "WS-2026-0114",
    firstDay: 1,
    receivedDay: 10,
    approvedDay: 10,
    paidDay: 12,
    missed: "YW1266",
    fixed: { YW1394: [4, 9, 81, 8] },
  });
  const wasteWeek2 = wasteInvoice({
    number: "WS-2026-0121",
    firstDay: 8,
    receivedDay: 16,
    approvedDay: 17,
    paidDay: 18,
  });
  const wasteWeek3 = wasteInvoice({
    number: "WS-2026-0128",
    firstDay: 15,
    receivedDay: 23,
    approvedDay: 24,
    paidDay: 25,
    missed: "YW1230",
    fixed: { YW1394: [18, 10, 73, 8] },
  });

  // --- Info screens, third contractor: two paid invoices in November.
  const screensOctober = makeInvoice({
    number: "IS-2026-0006",
    contractor: CONTRACTOR_SIGNAGE,
    contractNumber: "NIC-INFO-2026-002",
    serviceType: "info_screen",
    periodStart: ymd(2026, 10, 16),
    periodEnd: ymd(2026, 10, 31),
    receivedAt: nic(2026, 11, 3, 9, 20),
    lines: uptimeLines(
      "IS-2026-0006",
      "screen",
      "Info screen maintenance",
      SCREENS.map((device, i) => (i === 2 ? { device, offlineDays: [9] } : { device })),
      ymd(2026, 10, 16),
      ymd(2026, 10, 31),
    ),
    summary: "All 6 screens met the service level. Makariou Avenue 3 was offline on one day, within the allowance.",
    history: { paid: { approvedAt: nic(2026, 11, 4, 11, 0), paidAt: nic(2026, 11, 6, 10, 30) } },
  });
  const screensNovember = makeInvoice({
    number: "IS-2026-0007",
    contractor: CONTRACTOR_SIGNAGE,
    contractNumber: "NIC-INFO-2026-002",
    serviceType: "info_screen",
    periodStart: ymd(2026, 11, 1),
    periodEnd: ymd(2026, 11, 15),
    receivedAt: nic(2026, 11, 17, 9, 5),
    lines: uptimeLines(
      "IS-2026-0007",
      "screen",
      "Info screen maintenance",
      SCREENS.map((device, i) => (i === 4 ? { device, offlineDays: [6, 7, 8, 9, 10, 11] } : { device })),
      ymd(2026, 11, 1),
      ymd(2026, 11, 15),
    ),
    summary:
      "5 of 6 screens met the service level. Stasikratous 5 was offline on 6 of 15 days, so its maintenance is not confirmed.",
    history: { paid: { approvedAt: nic(2026, 11, 18, 14, 0), paidAt: nic(2026, 11, 20, 9, 45) } },
  });

  // --- Cameras, fourth contractor: one paid invoice and one awaiting decision.
  const camerasPaid = makeInvoice({
    number: "CAM-2026-0011",
    contractor: CONTRACTOR_SECURITY,
    contractNumber: "NIC-CCTV-2026-002",
    serviceType: "camera",
    periodStart: ymd(2026, 10, 18),
    periodEnd: ymd(2026, 10, 31),
    receivedAt: nic(2026, 11, 3, 14, 10),
    lines: uptimeLines(
      "CAM-2026-0011",
      "camera",
      "Camera maintenance",
      CAMERAS.map((device, i) => (i === 5 ? { device, offlineDays: [4] } : { device })),
      ymd(2026, 10, 18),
      ymd(2026, 10, 31),
    ),
    summary: "All 8 cameras met the service level. Onasagorou cam05 was offline on one day, within the allowance.",
    history: { paid: { approvedAt: nic(2026, 11, 4, 16, 20), paidAt: nic(2026, 11, 6, 11, 0) } },
  });
  const camerasAwaiting = makeInvoice({
    number: "CAM-2026-0012",
    contractor: CONTRACTOR_SECURITY,
    contractNumber: "NIC-CCTV-2026-002",
    serviceType: "camera",
    periodStart: ymd(2026, 11, 1),
    periodEnd: ymd(2026, 11, 14),
    receivedAt: nic(2026, 11, 28, 8, 40),
    lines: uptimeLines(
      "CAM-2026-0012",
      "camera",
      "Camera maintenance",
      CAMERAS.map((device, i) => {
        if (i === 1) return { device, offlineDays: [6, 7, 8] };
        if (i === 2) return { device, offlineDays: [11] };
        return { device };
      }),
      ymd(2026, 11, 1),
      ymd(2026, 11, 14),
    ),
    summary:
      "7 of 8 cameras met the service level. Stasikratous cam18 was offline on 3 of 14 days, so its maintenance is not confirmed.",
  });

  return [
    demo,
    fullyVerified,
    camerasAwaiting,
    rejected,
    paidLights,
    paidLightsLate,
    wasteWeek1,
    wasteWeek2,
    wasteWeek3,
    screensOctober,
    screensNovember,
    camerasPaid,
    paidOctober,
  ];
}
