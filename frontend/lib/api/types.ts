/**
 * The frontend's own model of the data: what the screens work with.
 *
 * It is not the backend's wire format. The mock produces these types directly; the real
 * backend's responses (generated types in lib/api/backend/dto.ts) are mapped onto them in
 * lib/api/backend/adapt.ts, the one place that knows both sides.
 *
 * Conventions: invoice-level dates are ISO 8601 strings; sensor reading timestamps are
 * integer milliseconds UTC. Amounts are EUR in integer cents (Cents).
 */

import type { Cents } from "../money";

export type Verdict = "confirmed" | "not_confirmed" | "no_data";

/**
 * blocked: the invoice cannot be decided or paid here (voided, or changed at its source
 * after the check). It is never shown as rejected.
 */
export type InvoiceStatus =
  | "received"
  | "verified"
  | "approved"
  | "financed"
  | "paid"
  | "rejected"
  | "blocked";

/** pending: the sensors have not finished checking; there is no confirmed amount yet. */
export type VerificationStatus = "fully_verified" | "needs_review" | "pending";

/**
 * offered: the contractor may take the advance. paid: the bank paid the advance.
 * repaid: the municipality paid the bank and the bank released the remainder.
 */
export type FinancingStatus = "offered" | "accepted" | "paid" | "repaid";

export type ServiceType = "lighting" | "waste" | "camera" | "info_screen";

/** light: one entry per night. bin: fill-level series. camera / screen: one entry per day of the period. */
export type EvidenceKind = "light" | "bin" | "camera" | "screen";

export type NightState = "lit" | "dark" | "no_data";

/**
 * What a street light did during one night. Lights are off by day by design,
 * so only the night tells whether a repair worked.
 */
export interface NightReading {
  /** YYYY-MM-DD: the evening the night starts on. */
  night: string;
  state: NightState;
  /** Typical power draw that night, if the device reported it. */
  watts?: number;
}

export type UptimeState = "online" | "offline" | "no_data";

/** Whether a camera or an info screen was connected and working on one day of the period. */
export interface UptimeDay {
  /** YYYY-MM-DD */
  day: string;
  state: UptimeState;
}

/** Bin fill level. */
export interface Reading {
  /** Milliseconds UTC. */
  ts: number;
  /** Fill level in percent. */
  value: number;
}

export interface Pickup {
  /** Milliseconds UTC. */
  ts: number;
  level_before: number;
  level_after: number;
}

export interface Evidence {
  kind: EvidenceKind;
  /** Repair cutoff (= end of the invoice period), ms UTC. */
  cutoff: number;
  /** Lights: one entry per night, oldest first. Empty for other services. */
  nights: NightReading[];
  /** Cameras and info screens: one entry per day of the period, oldest first. Empty for other services. */
  days: UptimeDay[];
  /** Bins: fill-level series, oldest first. Empty for other services. */
  readings: Reading[];
  /** Bins: collections recorded by the sensor. Empty for other services. */
  pickups: Pickup[];
  /** Latest data the device sent at verification time, even outside the window. */
  last_data_ts: number | null;
  /** Raw latest value, for tooltips only. */
  latest_value: string | null;
  /** State reported by the sensor platform (e.g. "Offline"), for the evidence line and tooltips. */
  platform_state: string | null;
  /**
   * False when no verification rule exists for this kind of device: the observations are
   * shown for information and the line cannot be confirmed or refuted by them.
   */
  verifiable: boolean;
}

/** A line as the contractor invoiced it. */
export interface InvoiceLineItem {
  id: string;
  device_id: string;
  description: string;
  quantity: number;
  unit_price: Cents;
  amount: Cents;
}

/** A line with what the sensors said about it. */
export interface InvoiceLine extends InvoiceLineItem {
  verdict: Verdict;
  /**
   * Why the verdict is what it is, in the reader's language, when the checker says so
   * itself. Null when the screen words the evidence (the mock).
   */
  reason: string | null;
  evidence: Evidence;
}

/**
 * Invoice factoring with a reserve. The bank advances part of the financed amount
 * today and keeps a fee; when the municipality pays the bank, the bank keeps its
 * advance and releases the remainder to the contractor.
 * Example: financed €680.00, advance 95 % = €646.00, fee 1 % = €6.80, paid today
 * €639.20; after the municipality pays €680.00 the remainder €34.00 follows.
 * The contractor receives €673.20 in all: the invoice less the fee.
 */
export interface FinancingOffer {
  id: string;
  invoice_id: string;
  /** The bank that makes the offer and pays the advance. */
  bank: Party;
  status: FinancingStatus;
  /** min(approved amount, verified amount). */
  financed_amount: Cents;
  advance_rate: number;
  fee_rate: number;
  advance_amount: Cents;
  /** Fee on the financed amount, taken from the advance. */
  fee_amount: Cents;
  /** "You receive today": advance minus fee. */
  net_amount: Cents;
  /** Part of the financed amount the bank holds back until the municipality pays. */
  reserve_amount: Cents;
  /** What the bank passes to the contractor once the municipality has paid: the payment less the advance. */
  remainder_amount: Cents;
  paid_at: string | null;
  reference: string | null;
  remainder_paid_at: string | null;
  remainder_reference: string | null;
}

export type Payee = "contractor" | "bank";

export interface Payment {
  amount: Cents;
  paid_at: string;
  payee: Payee;
  payee_name: string;
  reference: string;
}

export type InvoiceEventType =
  | "received"
  | "verified"
  | "approved"
  | "rejected"
  | "advance_paid"
  | "paid"
  | "remainder_paid";

export interface InvoiceEvent {
  id: string;
  ts: string;
  type: InvoiceEventType;
  actor: string;
  amount: Cents | null;
  note: string | null;
}

export interface Party {
  id: string;
  name: string;
  /** The name in other languages, keyed by language code ("el"). Shown instead of name when present. */
  names?: Record<string, string>;
}

export type VerdictCounts = Record<Verdict, number>;

/** What every viewer of an invoice may see: the invoice itself and the decisions on it. */
export interface InvoiceCore {
  id: string;
  number: string;
  contractor: Party;
  customer: Party;
  contract_number: string;
  service_type: ServiceType;
  /** YYYY-MM-DD */
  period_start: string;
  /** YYYY-MM-DD */
  period_end: string;
  received_at: string;
  amount: Cents;
  status: InvoiceStatus;
  approved_amount: Cents | null;
  note: string | null;
  rejection_reason: string | null;
  decided_by: string | null;
  decided_at: string | null;
  financing: FinancingOffer | null;
  payment: Payment | null;
  /**
   * A payment on this invoice was sent and its outcome is not confirmed yet (in flight, or
   * unknown after a provider error). Nothing more may be paid until it is reconciled.
   */
  payment_pending: boolean;
}

/** The result of the sensor check, in summary. */
export interface SensorResult {
  verified_amount: Cents;
  verification_status: VerificationStatus;
  line_counts: VerdictCounts;
}

/** Invoice as the officer sees it in lists (no lines, no history). */
export interface InvoiceListItem extends InvoiceCore, SensorResult {}

/** Invoice as the officer sees it. */
export interface Invoice extends InvoiceListItem {
  /** Short summary for the officer, in the reader's language. */
  summary: string;
  /** Who wrote it: a language model, or the fixed rules themselves. The screen says which. */
  summary_source: "ai" | "rules";
  lines: InvoiceLine[];
  events: InvoiceEvent[];
}

/**
 * A contractor's own invoice in lists. Until the officer decides, the sensor result is
 * withheld by the API itself ("withheld"): no confirmed amount, no verdict counts.
 */
export type MyInvoiceListItem = (InvoiceListItem & { result: "published" }) | (InvoiceCore & { result: "withheld" });

/** A contractor's own invoice. While the result is withheld there are no verdicts, no evidence and no summary. */
export type MyInvoice =
  | (Invoice & { result: "published" })
  | (InvoiceCore & { result: "withheld"; lines: InvoiceLineItem[]; events: InvoiceEvent[] });

export interface PublicServiceTotal {
  service_type: ServiceType;
  paid_amount: Cents;
  /** Jobs invoiced and jobs confirmed by sensors. Null when the source does not publish them. */
  jobs: number | null;
  jobs_confirmed: number | null;
}

export interface PublicPayment {
  /** Unique per published payment. */
  invoice_id: string;
  paid_at: string;
  service_type: ServiceType;
  contractor_name: string;
  /** The amount invoiced. Null when the source does not publish it. */
  amount: Cents | null;
  paid_amount: Cents;
  jobs: number | null;
  jobs_confirmed: number | null;
}

/** How the devices of one service are doing right now, for the public page. */
export interface CityServiceStatus {
  service_type: ServiceType;
  /** Devices of this service connected to the city platform. */
  total: number;
  /** Working and reporting (a street light that was on last night, a camera online). */
  active: number;
  /** Reporting, but not working (a street light that stayed dark). */
  faulty: number;
  /** Sending no data. */
  silent: number;
}

/** What a device's own latest readings say: the three counts of CityServiceStatus, per device. */
export type CityDeviceState = "active" | "faulty" | "silent";

/** One device of the city platform, where the platform says it is. */
export interface CityDevice {
  /** The platform's name for the device, as invoices name it. */
  id: string;
  service_type: ServiceType;
  lat: number;
  lon: number;
  state: CityDeviceState;
}

/** The devices the signed-in user may see on the map of their workspace. */
export interface CityDevices {
  /** Devices that have a position. Empty when the source has none. */
  devices: CityDevice[];
  /** Devices the platform lists without a position: counted, not drawn. */
  unlocated: number;
}

/** The state of the city platform, shown in the header chip. */
export interface Workspace {
  /**
   * Devices of each verified service on the city platform, in display order. Empty when
   * the source has no count per service.
   */
  city_status: CityServiceStatus[];
  /** When the platform data was last synced, ISO 8601. Null when unknown. */
  synced_at: string | null;
}

/** Who may use a workspace. The public pages need no session. */
export type SessionRole = "officer" | "contractor";

export interface SessionUser {
  id: string;
  name: string;
  email: string;
}

/** The signed-in user, their role and the organisation they act for. */
export interface Session {
  user: SessionUser;
  role: SessionRole;
  /** The municipality for an officer, the company for a contractor. */
  organisation: Party;
}

export interface SignInInput {
  /** What the user signs in with: an email on the mock, a username on the backend. */
  email: string;
  password: string;
}

export interface PublicSummary {
  /** YYYY-MM */
  month: string;
  /** Months that have published payments, oldest first (YYYY-MM). */
  months: string[];
  /** One entry per service, in display order. Empty when the source has no count per service. */
  city_status: CityServiceStatus[];
  /** When the device counts were last read from the city platform, ISO 8601. Null when unknown. */
  city_checked_at: string | null;
  invoiced_amount: Cents;
  verified_amount: Cents;
  paid_amount: Cents;
  /** Invoiced work the sensors did not confirm, which was therefore not paid. */
  not_confirmed_amount: Cents;
  /** Work the sensors confirmed that the officer still did not approve for payment. */
  not_approved_amount: Cents;
  services: PublicServiceTotal[];
  payments: PublicPayment[];
}

export interface ApproveInput {
  amount: Cents;
  note?: string;
}

export interface RejectInput {
  rejectionReason: string;
}

export interface Api {
  /** The signed-in user, or null when nobody is signed in. */
  getSession(): Promise<Session | null>;
  /** Null when the email or password is wrong; throws on any other failure. */
  signIn(input: SignInInput): Promise<Session | null>;
  signOut(): Promise<void>;
  /** Demo helper: sign in as the demo account of a role. Used only when NEXT_PUBLIC_DEMO_MODE is on. */
  signInAsDemo(role: SessionRole): Promise<Session>;
  /** City platform status for the header chip. */
  getWorkspace(): Promise<Workspace>;
  /** Officer inbox: every invoice. Needs an officer session. */
  listInvoices(): Promise<InvoiceListItem[]>;
  getInvoice(id: string): Promise<Invoice>;
  /**
   * The signed-in contractor's own invoices. The session decides whose: the client never
   * sends a contractor id, and another contractor's invoice is "not found".
   */
  getMyInvoices(): Promise<MyInvoiceListItem[]>;
  getMyInvoice(id: string): Promise<MyInvoice>;
  /**
   * The four actions that move money or decide it take an idempotency key: one key per
   * attempt (see newIdempotencyKey). Repeating a call with the same key returns the first
   * result and never acts twice.
   */
  approveInvoice(id: string, input: ApproveInput, idempotencyKey: string): Promise<Invoice>;
  rejectInvoice(id: string, input: RejectInput, idempotencyKey: string): Promise<Invoice>;
  payInvoice(id: string, idempotencyKey: string): Promise<Invoice>;
  acceptFinancing(offerId: string, idempotencyKey: string): Promise<MyInvoice>;
  getPublicSummary(month: string): Promise<PublicSummary>;
  /**
   * The devices for the map of a workspace. The session decides which: an officer gets every
   * device of the verified services, a contractor only the devices their own invoices name
   * that are not working (faulty or silent).
   */
  getCityDevices(): Promise<CityDevices>;
  /** Demo helper: restore the initial state. */
  resetDemo(): Promise<void>;
}
