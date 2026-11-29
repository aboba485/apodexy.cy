/**
 * From the backend's responses to the frontend's model. Everything the screens need
 * that the backend names, shapes or means differently is settled here, in pure
 * functions; the screens never see a backend DTO.
 *
 * The backend types are generated from its OpenAPI document (docs/openapi.json).
 * What the backend does not provide is marked GAP and listed in INTEGRATION_REPORT.md.
 */

import { add, sub, ZERO, type Cents } from "../../money";
import type {
  CityDevices,
  CityServiceStatus,
  Evidence,
  EvidenceKind,
  FinancingOffer,
  Invoice,
  InvoiceCore,
  InvoiceEvent,
  InvoiceLine,
  InvoiceLineItem,
  InvoiceListItem,
  InvoiceStatus,
  MyInvoice,
  MyInvoiceListItem,
  Party,
  Payment,
  PublicSummary,
  ServiceType,
  Session,
  VerificationStatus,
  Workspace,
} from "../types";
import { moneyFromWire } from "../wire";
import type {
  CityDevicesDto,
  CityServiceDto,
  EvidencePanelDto,
  FinancingDto,
  InvoiceDetailDto,
  InvoiceSummaryDto,
  LineDto,
  PublicInvoiceDto,
  PublicSummaryDto,
  SessionDto,
  WorkspaceDto,
  WorkspacePartyDto,
} from "./dto";

/** The two organisations of a workspace, as the backend names them for this session. */
export interface Parties {
  municipality: Party;
  contractor: Party;
}

// ------------------------------------------------------------------ small conversions

const money = (value: string | null | undefined): Cents => (value === null || value === undefined ? ZERO : moneyFromWire(value));
const moneyOrNull = (value: string | null | undefined): Cents | null => (value === null || value === undefined ? null : moneyFromWire(value));
const millis = (iso: string): number => Date.parse(iso);
const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);

function party(id: string, dto: WorkspacePartyDto): Party {
  return dto.name_el ? { id, name: dto.name, names: { el: dto.name_el } } : { id, name: dto.name };
}

export function toParties(workspace: WorkspaceDto): Parties {
  return { municipality: party("municipality", workspace.municipality), contractor: party("contractor", workspace.contractor) };
}

/**
 * GAP: an advance offer does not say which bank makes it. The name is known only from a
 * later payment (payee_name). Until the backend sends the bank as a party, it is named here.
 */
const BANK: Party = { id: "bank", name: "Bank of Cyprus", names: { el: "Τράπεζα Κύπρου" } };

// ------------------------------------------------------------------ services and statuses

const SERVICES: Record<string, ServiceType> = {
  lighting: "lighting",
  waste_collection: "waste",
  camera: "camera",
  info_screen: "info_screen",
};

const EVIDENCE_KIND: Record<ServiceType, EvidenceKind> = { lighting: "light", waste: "bin", camera: "camera", info_screen: "screen" };

/**
 * The service of an invoice. A "mixed" invoice (several services) takes the first one the
 * frontend knows: the screens show one evidence view per invoice.
 */
function serviceOf(dto: { service_type?: string | null; service_types?: string[] | null }): ServiceType {
  for (const name of [dto.service_type, ...(dto.service_types ?? [])]) {
    if (name && SERVICES[name]) return SERVICES[name];
  }
  return "lighting";
}

/** An advance the contractor took: the invoice is "financed" until the municipality pays. */
const ADVANCE_TAKEN = new Set(["accepted", "paid"]);

/**
 * The backend's ten states as the frontend's seven. "partially_paid" with the approved
 * amount settled is "paid": what remains unpaid was never approved. A state the frontend
 * cannot act on (voided, changed at the source, unknown) is "blocked", never "rejected".
 */
function statusOf(dto: InvoiceSummaryDto): InvoiceStatus {
  switch (dto.status) {
    case "received":
    case "awaiting_verification":
      return "received";
    case "fully_verified":
    case "needs_review":
      return "verified";
    case "rejected":
      return "rejected";
    case "approved":
    case "partially_paid":
    case "paid":
      if (dto.status === "paid" || dto.approved_settled) return "paid";
      return dto.financing && ADVANCE_TAKEN.has(dto.financing.status) ? "financed" : "approved";
    default:
      return "blocked";
  }
}

function verificationOf(dto: InvoiceSummaryDto): VerificationStatus {
  if (dto.verified_amount === null) return "pending";
  return dto.verification_status === "fully_verified" ? "fully_verified" : "needs_review";
}

// ------------------------------------------------------------------ financing and payment

/**
 * The advance offer. An offer nobody can take (the executor is unavailable, or the
 * invoice was paid directly) is not shown as an offer, and neither is a failed one.
 */
function toOffer(dto: FinancingDto | null | undefined): FinancingOffer | null {
  if (!dto) return null;
  if (dto.status === "unknown" || dto.status === "failed" || dto.status === "cancelled") return null;
  if (dto.status === "offered" && !dto.can_accept) return null;
  const released = dto.reserve_released;
  return {
    id: dto.id,
    invoice_id: dto.invoice_id,
    bank: BANK,
    status: dto.status,
    financed_amount: money(dto.financed),
    advance_rate: Number(dto.advance_rate),
    fee_rate: Number(dto.fee_rate),
    advance_amount: money(dto.advance),
    fee_amount: money(dto.fee),
    net_amount: money(dto.net_today),
    reserve_amount: money(dto.reserve),
    // What the bank passes on after the municipality pays: the reserve, once it is released.
    remainder_amount: released ? money(dto.remainder_released) : money(dto.reserve),
    paid_at: dto.paid_at ?? null,
    reference: dto.advance_reference ?? null,
    remainder_paid_at: released ? (dto.repaid_at ?? null) : null,
    remainder_reference: released ? (dto.reserve_reference ?? null) : null,
  };
}

/** Payment states that mean "sent, outcome not known yet". */
const IN_FLIGHT = new Set(["sending", "submitted", "pending", "unknown"]);

/**
 * True while a payment is in flight. The backend reserves the amount of such a payment and
 * keeps the operation open; the card's own payments say the same more directly.
 */
function paymentPending(dto: InvoiceSummaryDto, detail?: InvoiceDetailDto): boolean {
  if (detail && detail.payments.some((p) => IN_FLIGHT.has(p.status))) return true;
  return dto.pending_operation_id !== null && money(dto.reserved_amount) > 0;
}

/** The completed payments of an invoice as one: their sum, and the route and time of the last. */
function toPayment(detail: InvoiceDetailDto): Payment | null {
  const completed = detail.payments.filter((p) => p.status === "completed");
  const last = completed[completed.length - 1];
  if (!last) return null;
  return {
    amount: add(...completed.map((p) => money(p.amount))),
    paid_at: last.updated_at,
    payee: last.payee === "bank" ? "bank" : "contractor",
    payee_name: last.payee_name ?? detail.contractor,
    reference: last.reference ?? "",
  };
}

/**
 * GAP: the list does not carry payments. For a settled invoice the list item gets the
 * total paid and the time of the last change; the card has the real payments.
 */
function paymentFromSummary(dto: InvoiceSummaryDto, offer: FinancingOffer | null): Payment | null {
  const paid = money(dto.paid_amount);
  if (paid <= 0) return null;
  const toBank = offer !== null && offer.status === "repaid";
  return {
    amount: paid,
    paid_at: dto.updated_at,
    payee: toBank ? "bank" : "contractor",
    payee_name: toBank ? offer.bank.name : dto.contractor,
    reference: "",
  };
}

// ------------------------------------------------------------------ invoices

function toCore(
  dto: InvoiceSummaryDto,
  parties: Parties,
  payment: Payment | null,
  offer: FinancingOffer | null,
  detail?: InvoiceDetailDto,
): InvoiceCore {
  const status = statusOf(dto);
  const day = dto.created_at.slice(0, 10);
  return {
    id: dto.id,
    number: dto.number,
    // GAP: the contractor is a name, with no id and no Greek name.
    contractor: { id: dto.contractor, name: dto.contractor },
    customer: parties.municipality,
    contract_number: dto.contract_number ?? "",
    service_type: serviceOf(dto),
    period_start: dto.period.start_date ?? day,
    period_end: dto.period.end_date ?? day,
    received_at: dto.created_at,
    amount: money(dto.amount),
    status,
    approved_amount: moneyOrNull(dto.approved_amount),
    note: status === "rejected" ? null : (dto.decision_note ?? null),
    rejection_reason: status === "rejected" ? (dto.decision_note ?? null) : null,
    decided_by: null,
    decided_at: null,
    financing: offer,
    payment: status === "paid" ? payment : null,
    payment_pending: paymentPending(dto, detail),
  };
}

function sensorResult(dto: InvoiceSummaryDto) {
  const counts = dto.line_counts;
  return {
    verified_amount: money(dto.verified_amount),
    verification_status: verificationOf(dto),
    line_counts: { confirmed: counts?.confirmed ?? 0, not_confirmed: counts?.not_confirmed ?? 0, no_data: counts?.no_data ?? 0 },
  };
}

export function toListItem(dto: InvoiceSummaryDto, parties: Parties): InvoiceListItem {
  const offer = toOffer(dto.financing);
  return { ...toCore(dto, parties, paymentFromSummary(dto, offer), offer), ...sensorResult(dto) };
}

function toEvidence(panel: EvidencePanelDto | null | undefined, service: ServiceType): Evidence {
  if (!panel) {
    return { kind: EVIDENCE_KIND[service], cutoff: 0, nights: [], days: [], readings: [], pickups: [], last_data_ts: null, latest_value: null, platform_state: null, verifiable: true };
  }
  const nights = panel.nights ?? [];
  const days = panel.days ?? [];
  const observed = [...nights, ...days].flatMap((entry) => (entry.observed_at ? [millis(entry.observed_at)] : []));
  const kind = SERVICES[panel.kind];
  return {
    kind: kind ? EVIDENCE_KIND[kind] : EVIDENCE_KIND[service],
    cutoff: panel.repair_cutoff ? millis(panel.repair_cutoff) : 0,
    nights: nights.map((n) => (n.watts === null ? { night: n.night, state: n.state } : { night: n.night, state: n.state, watts: Number(n.watts) })),
    days: days.map((d) => ({ day: d.date, state: d.state })),
    readings: (panel.fill_series ?? []).map((p) => ({ ts: millis(p.ts), value: Number(p.level) })),
    pickups: (panel.pickups ?? []).map((p) => ({ ts: millis(p.ts), level_before: Number(p.level_before), level_after: Number(p.level_after) })),
    last_data_ts: observed.length > 0 ? Math.max(...observed) : null,
    latest_value: null,
    platform_state: panel.platform_state === "unknown" ? null : panel.platform_state,
    verifiable: panel.rule_supported,
  };
}

function toLineItem(line: LineDto): InvoiceLineItem {
  return {
    id: line.id,
    device_id: line.device_id ?? line.code ?? "",
    description: line.description,
    quantity: Number(line.quantity),
    unit_price: money(line.unit_price),
    amount: money(line.amount),
  };
}

function toLine(line: LineDto, service: ServiceType): InvoiceLine {
  return {
    ...toLineItem(line),
    // A line the rules have not judged yet counts as "no data": it is not confirmed and not refuted.
    verdict: line.verification?.verdict ?? "no_data",
    reason: line.verification?.reason ?? null,
    evidence: toEvidence(line.evidence_panel, service),
  };
}

/**
 * The history the screens show: the steps a person cares about. Internal steps (requests,
 * evidence capture) are left out. A completed payment is a step of its own, taken from the
 * payments, because the backend's payment events do not carry the amount.
 * GAP: events name roles ("officer", "jinius"), not people; the organisation stands in.
 */
function toEvents(detail: InvoiceDetailDto, parties: Parties): InvoiceEvent[] {
  const events: InvoiceEvent[] = [];
  const push = (id: string, ts: string, type: InvoiceEvent["type"], actor: string, amount: Cents | null = null, note: string | null = null) =>
    events.push({ id, ts, type, actor, amount, note });
  for (const event of detail.events) {
    const data = event.data as Record<string, unknown>;
    const amount = moneyOrNull(text(data.amount));
    switch (event.kind) {
      case "received":
        push(event.id, event.created_at, "received", detail.contractor);
        break;
      case "verified":
        push(event.id, event.created_at, "verified", parties.municipality.name);
        break;
      case "approved":
        push(event.id, event.created_at, "approved", parties.municipality.name, amount, text(data.note));
        break;
      case "rejected":
        push(event.id, event.created_at, "rejected", parties.municipality.name, null, text(data.note));
        break;
      case "advance_paid":
        push(event.id, event.created_at, "advance_paid", BANK.name, amount);
        break;
      case "reserve_released":
        push(event.id, event.created_at, "remainder_paid", BANK.name, amount);
        break;
    }
  }
  for (const payment of detail.payments) {
    if (payment.status === "completed") push(payment.id, payment.updated_at, "paid", parties.municipality.name, money(payment.amount));
  }
  return events.sort((a, b) => a.ts.localeCompare(b.ts));
}

/** Who decided and when, from the decision in the history. */
function decision(events: InvoiceEvent[]): Pick<InvoiceCore, "decided_by" | "decided_at"> {
  const decided = [...events].reverse().find((event) => event.type === "approved" || event.type === "rejected");
  return { decided_by: decided?.actor ?? null, decided_at: decided?.ts ?? null };
}

export function toInvoice(dto: InvoiceDetailDto, parties: Parties): Invoice {
  const offer = toOffer(dto.financing);
  const core = toCore(dto, parties, toPayment(dto), offer, dto);
  const events = toEvents(dto, parties);
  return {
    ...core,
    ...decision(events),
    ...sensorResult(dto),
    summary: dto.summary ?? "",
    summary_source: dto.summary_source === "openai" ? "ai" : "rules",
    lines: dto.lines.map((line) => toLine(line, core.service_type)),
    events,
  };
}

/** A contractor's list entry. The backend withholds the sensor result until the officer decides. */
export function toMyListItem(dto: InvoiceSummaryDto, parties: Parties): MyInvoiceListItem {
  const item = toListItem(dto, parties);
  if (!dto.verification_withheld) return { ...item, result: "published" };
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { verified_amount, verification_status, line_counts, ...core } = item;
  return { ...core, result: "withheld" };
}

export function toMyInvoice(dto: InvoiceDetailDto, parties: Parties): MyInvoice {
  if (!dto.verification_withheld) return { ...toInvoice(dto, parties), result: "published" };
  const offer = toOffer(dto.financing);
  const events = toEvents(dto, parties);
  return {
    ...toCore(dto, parties, toPayment(dto), offer, dto),
    ...decision(events),
    result: "withheld",
    lines: dto.lines.map(toLineItem),
    events,
  };
}

// ------------------------------------------------------------------ session, workspace, public page

/**
 * GAP: the session names a subject and an organisation id, not a person or an
 * organisation. The subject stands in for the name; the organisation comes from the workspace.
 */
export function toSession(dto: SessionDto, parties: Parties): Session | null {
  if (dto.role !== "officer" && dto.role !== "contractor") return null;
  const organisation = dto.role === "officer" ? parties.municipality : parties.contractor;
  return {
    user: { id: dto.subject, name: dto.subject, email: "" },
    role: dto.role,
    organisation: { ...organisation, id: dto.organization_id },
  };
}

/**
 * Devices per service, from the backend's saved snapshot of the provider's whole catalogue
 * (city_services). Empty until the backend's worker has taken its first snapshot: then the
 * screens show no count. A service with no devices in the catalogue is left out.
 */
function toCityStatus(services: CityServiceDto[]): CityServiceStatus[] {
  return services.flatMap((service) => {
    const type = SERVICES[service.service_type];
    if (!type || service.total <= 0) return [];
    return [{ service_type: type, total: service.total, active: service.active, faulty: service.faulty, silent: service.silent }];
  });
}

/** When the device counts were last read from the platform, if they ever were. */
function snapshotTime(services: CityServiceDto[]): string | null {
  return services.reduce<string | null>((latest, s) => (latest === null || s.checked_at > latest ? s.checked_at : latest), null);
}

/** The devices the backend gives this session, with their positions. A service the screens do not know is left out. */
export function toCityDevices(dto: CityDevicesDto): CityDevices {
  return {
    devices: dto.items.flatMap((device) => {
      const type = SERVICES[device.service_type];
      return type ? [{ id: device.name, service_type: type, lat: device.lat, lon: device.lon, state: device.state }] : [];
    }),
    unlocated: dto.unlocated,
  };
}

export function toWorkspace(dto: WorkspaceDto): Workspace {
  return {
    city_status: toCityStatus(dto.city_services),
    synced_at: snapshotTime(dto.city_services) ?? dto.synced_at ?? dto.city_status.checked_at ?? null,
  };
}

/** The header of a visitor without a session: the platform status that the public summary carries. */
export function toPublicWorkspace(dto: PublicSummaryDto): Workspace {
  return { city_status: toCityStatus(dto.city_services), synced_at: snapshotTime(dto.city_services) ?? dto.city_status.checked_at ?? null };
}

const SERVICE_ORDER: ServiceType[] = ["lighting", "waste", "camera", "info_screen"];

/**
 * The public month. The backend's totals are audit measures that overlap; the page needs
 * three that add up: paid, not confirmed by sensors, and confirmed but not approved.
 *   invoiced      = confirmed + unverified
 *   not confirmed = unverified (billed - verified: negative verdicts and missing data alike)
 *   not approved  = not_approved - unverified, never below zero
 * `invoices` are the published invoices, joined in for the amount each payment was billed for.
 * GAP: jobs and confirmed jobs per service and per payment are not published.
 */
export function toPublicSummary(dto: PublicSummaryDto, invoices: PublicInvoiceDto[]): PublicSummary {
  const unverified = money(dto.unverified);
  const notApproved = sub(money(dto.not_approved), unverified);
  const billed = new Map(invoices.map((invoice) => [invoice.publication_id, money(invoice.billed_amount)]));
  const paidByService = new Map<ServiceType, Cents>();
  for (const service of dto.services) {
    const type = SERVICES[service.service_type];
    if (type) paidByService.set(type, add(paidByService.get(type) ?? ZERO, money(service.paid)));
  }
  return {
    month: dto.month,
    months: dto.months ?? [],
    city_status: toCityStatus(dto.city_services),
    city_checked_at: snapshotTime(dto.city_services),
    invoiced_amount: add(money(dto.confirmed), unverified),
    verified_amount: money(dto.confirmed),
    paid_amount: money(dto.paid),
    not_confirmed_amount: unverified,
    not_approved_amount: notApproved > 0 ? notApproved : ZERO,
    services: SERVICE_ORDER.map((service_type) => ({
      service_type,
      paid_amount: paidByService.get(service_type) ?? ZERO,
      jobs: null,
      jobs_confirmed: null,
    })),
    payments: dto.recent_payments.map((payment) => ({
      // One invoice can be published more than once: the publication is the unique thing.
      invoice_id: payment.publication_id,
      paid_at: payment.paid_at,
      service_type: serviceOf({ service_type: payment.service_type }),
      contractor_name: payment.contractor,
      amount: billed.get(payment.publication_id) ?? null,
      paid_amount: money(payment.amount),
      jobs: null,
      jobs_confirmed: null,
    })),
  };
}
