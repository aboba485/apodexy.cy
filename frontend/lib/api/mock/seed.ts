/**
 * Deterministic mock data. Same output on every run: all "randomness" comes
 * from a PRNG seeded with the device ID. All figures are illustrative.
 */

import type {
  Evidence,
  Invoice,
  InvoiceEvent,
  InvoiceLine,
  NightReading,
  Party,
  Reading,
  ServiceType,
  Verdict,
  VerdictCounts,
} from "../types";

const HOUR = 3_600_000;

export const CONTRACTOR_LIGHTING: Party = {
  id: "ctr-lighting",
  name: "Apodeixi Demo Lighting Services Ltd",
};
export const CONTRACTOR_WASTE: Party = {
  id: "ctr-waste",
  name: "Nicosia Waste Services Ltd",
};
export const CUSTOMER: Party = { id: "nicosia", name: "Nicosia Municipality" };
export const BANK_NAME = "Bank of Cyprus";
export const OFFICER_NAME = "Eleni Georgiou, Finance Officer";
export const AGENT_NAME = "Apodeixi agent";

export const ADVANCE_RATE = 0.95;
export const FEE_RATE = 0.01;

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

function addDays(day: string, delta: number): string {
  const [y, m, d] = parseYmd(day);
  const date = new Date(Date.UTC(y, m - 1, d + delta));
  return ymd(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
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
  const base = { kind: "light" as const, cutoff, readings: [], pickups: [] };

  if (spec.verdict === "no_data") {
    // Like the real YL1508: silent since 19 Feb 2026, its last value is stale.
    return {
      ...base,
      nights: dates.map((night): NightReading => ({ night, state: "no_data" })),
      last_data_ts: 1771476557889,
      latest_value: "last_lamp_status = False",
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
    readings,
    pickups: spec.pickup
      ? [{ ts: spec.pickup.at, level_before: spec.pickup.before, level_after: spec.pickup.after }]
      : [],
    last_data_ts: last.ts,
    latest_value: `level = ${last.value}`,
    platform_state: null,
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

function eur(n: number): string {
  return `€${Number.isInteger(n) ? n : n.toFixed(2)}`;
}

function makeInvoice(spec: InvoiceSpec): Invoice {
  const amount = spec.lines.reduce((s, l) => s + l.amount, 0);
  const verified = spec.lines
    .filter((l) => l.verdict === "confirmed")
    .reduce((s, l) => s + l.amount, 0);
  const counts = countVerdicts(spec.lines);
  const id = spec.number.toLowerCase();
  const verifiedAt = spec.receivedAt + 70_000;

  const events: InvoiceEvent[] = [
    { ts: iso(spec.receivedAt), type: "received", actor: "Jinius", amount, note: null },
    {
      ts: iso(verifiedAt),
      type: "verified",
      actor: AGENT_NAME,
      amount: verified,
      note: `${eur(verified)} of ${eur(amount)} confirmed by sensors`,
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
    payment: null,
    summary: spec.summary,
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
      { ts: iso(paid.approvedAt), type: "approved", actor: OFFICER_NAME, amount: verified, note: null },
      { ts: iso(paid.paidAt), type: "paid", actor: OFFICER_NAME, amount: verified, note: `Paid to ${spec.contractor.name}` },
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
    unit_price: 85,
    amount: 85,
    verdict: spec.verdict,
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
    unit_price: 18,
    amount: 18,
    verdict: spec.pickup ? "confirmed" : "not_confirmed",
    evidence: binEvidence(spec, windowStart, windowEnd, cutoff),
  }));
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

  // --- WS-2026-0114: paid in November (waste, second contractor).
  const pickups: [string, number, number, number, number][] = [
    // device, day of November, hour, level before, level after
    ["YW1394", 4, 9, 81, 8],
    ["YW118", 3, 7, 77, 6],
    ["YW1201", 3, 8, 69, 9],
    ["YW1207", 4, 7, 88, 7],
    ["YW1215", 2, 10, 73, 8],
    ["YW1222", 5, 6, 92, 5],
    ["YW1230", 5, 8, 64, 9],
    ["YW1238", 2, 7, 79, 7],
    ["YW1244", 6, 9, 85, 6],
    ["YW1251", 6, 7, 71, 8],
    ["YW1259", 3, 11, 83, 9],
  ];
  const wasteSpecs: BinSpec[] = [
    ...pickups.map(([device, day, hour, before, after]) => ({
      device,
      pickup: { at: nic(2026, 11, day, hour, 14), before, after },
    })),
    { device: "YW1266", pickup: null },
  ];
  const paidWaste = makeInvoice({
    number: "WS-2026-0114",
    contractor: CONTRACTOR_WASTE,
    contractNumber: "NIC-WASTE-2026-003",
    serviceType: "waste",
    periodStart: ymd(2026, 11, 1),
    periodEnd: ymd(2026, 11, 7),
    receivedAt: nic(2026, 11, 10, 8, 30),
    lines: binLines(
      "WS-2026-0114",
      wasteSpecs,
      nic(2026, 10, 31),
      nic(2026, 11, 9),
      nic(2026, 11, 8),
    ),
    summary:
      "11 of 12 collections are confirmed by sensors. Bin YW1266 shows no collection in the period: its fill level kept rising.",
    history: { paid: { approvedAt: nic(2026, 11, 10, 15, 0), paidAt: nic(2026, 11, 12, 9, 30) } },
  });

  return [demo, fullyVerified, rejected, paidLights, paidWaste, paidOctober];
}
