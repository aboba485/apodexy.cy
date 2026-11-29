/**
 * Stateful mock of the Apodeixi API.
 *
 * The seed is rebuilt deterministically; only the decisions made during the demo
 * (approve / reject / advance / pay) are stored. They are kept in localStorage
 * so that a second browser tab sees them on its next poll, exactly as it would
 * with the real backend.
 *
 * Like the real backend, the mock checks who is asking: officer calls need an
 * officer session, a contractor sees only their own invoices, and failures are
 * ApiErrors with the status the backend would use.
 */

import { add, min, pct, sub, ZERO, type Cents } from "../../money";
import { ApiError } from "../errors";
import type {
  Api,
  FinancingOffer,
  Invoice,
  InvoiceEvent,
  InvoiceListItem,
  MyInvoice,
  MyInvoiceListItem,
  PublicPayment,
  PublicServiceTotal,
  PublicSummary,
  ServiceType,
  Session,
  SessionRole,
  Workspace,
} from "../types";
import {
  ADVANCE_RATE,
  BANK,
  CITY_STATUS,
  MOCK_ACCOUNTS,
  FEE_RATE,
  OFFICER_NAME,
  advanceReference,
  buildSeed,
  mockCityDevices,
  paymentReference,
  remainderReference,
  type MockAccount,
} from "./seed";

/** v2: amounts are integer cents. Older stored state is ignored. */
const STORAGE_KEY = "apodeixi-mock-state-v3";
/**
 * The signed-in mock account, per browser tab (sessionStorage): an officer tab and a
 * contractor tab of the same browser stay two people, as on two devices.
 */
const SESSION_KEY = "apodeixi-mock-session-v1";
const LATENCY_MS = 120;
/** The mock city platform always synced two minutes ago. */
const SYNC_AGE_MS = 2 * 60_000;

type Overlay = Partial<
  Pick<
    Invoice,
    | "status"
    | "approved_amount"
    | "note"
    | "rejection_reason"
    | "decided_by"
    | "decided_at"
    | "financing"
    | "payment"
  >
> & { events?: InvoiceEvent[] };

/** Everything the demo changed: decisions per invoice, and the idempotency keys already served. */
interface State {
  invoices: Record<string, Overlay>;
  /** Idempotency key -> invoice it acted on. A repeated key returns that invoice and acts no more. */
  keys: Record<string, string>;
}

const EMPTY: State = { invoices: {}, keys: {} };

let seedCache: Invoice[] | null = null;
let memoryFallback: State = EMPTY;
let memorySession: string | null = null;

function seed(): Invoice[] {
  if (!seedCache) seedCache = buildSeed();
  return seedCache;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Stored state is trusted only if it has the shape this version writes. */
function isState(value: unknown): value is State {
  if (!isRecord(value) || !isRecord(value.invoices) || !isRecord(value.keys)) return false;
  const known = new Set(seed().map((inv) => inv.id));
  return (
    Object.entries(value.invoices).every(([id, overlay]) => known.has(id) && isRecord(overlay)) &&
    Object.values(value.keys).every((id) => typeof id === "string" && known.has(id))
  );
}

function readState(): State {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return memoryFallback;
  }
  if (raw === null) return EMPTY;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (isState(parsed)) return parsed;
  } catch {
    // Not JSON: handled below.
  }
  console.warn("[mock] Stored demo state has an unexpected shape. Resetting to the seed.");
  window.localStorage.removeItem(STORAGE_KEY);
  return EMPTY;
}

function writeState(state: State): void {
  memoryFallback = state;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage unavailable (private mode): state stays in this tab only.
  }
}

function readSessionAccount(): string | null {
  try {
    return window.sessionStorage.getItem(SESSION_KEY);
  } catch {
    return memorySession;
  }
}

function writeSessionAccount(id: string | null): void {
  memorySession = id;
  try {
    if (id) window.sessionStorage.setItem(SESSION_KEY, id);
    else window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Storage unavailable: the session lives in memory for this tab.
  }
}

function toSession(account: MockAccount): Session {
  const { password: _password, role, organisation, ...user } = account;
  void _password;
  return { user, role, organisation };
}

/** The signed-in account with the given role. 401 without a session, 403 with the wrong role. */
function requireRole(role: SessionRole): MockAccount {
  const account = MOCK_ACCOUNTS.find((a) => a.id === readSessionAccount());
  if (!account) throw new ApiError("unauthenticated", 401, "No session");
  if (account.role !== role) throw new ApiError("forbidden", 403, `Needs the ${role} role`);
  return account;
}

function applyOverlay(invoice: Invoice, overlay: Overlay | undefined): Invoice {
  if (!overlay) return invoice;
  const { events, ...fields } = overlay;
  return { ...invoice, ...fields, events: [...invoice.events, ...(events ?? [])] };
}

function allInvoices(): Invoice[] {
  const { invoices } = readState();
  return seed().map((inv) => applyOverlay(inv, invoices[inv.id]));
}

function findInvoice(id: string): Invoice {
  const invoice = allInvoices().find((inv) => inv.id === id);
  if (!invoice) throw new ApiError("not_found", 404, `Invoice ${id} not found`);
  return invoice;
}

/** An invoice of the signed-in contractor. Somebody else's invoice does not exist for them: 404. */
function findOwnInvoice(id: string, account: MockAccount): Invoice {
  const invoice = allInvoices().find((inv) => inv.id === id && inv.contractor.id === account.organisation.id);
  if (!invoice) throw new ApiError("not_found", 404, `Invoice ${id} not found for ${account.organisation.id}`);
  return invoice;
}

/** The invoice a key already acted on, if this is a repeat of an earlier call. */
function alreadyDone(idempotencyKey: string): Invoice | null {
  const id = readState().keys[idempotencyKey];
  return id ? findInvoice(id) : null;
}

/** Applies a decision to an invoice, appends its events and remembers the idempotency key. */
function update(id: string, patch: Overlay, events: InvoiceEvent[], idempotencyKey: string): Invoice {
  const state = readState();
  const previous = state.invoices[id] ?? {};
  writeState({
    invoices: { ...state.invoices, [id]: { ...previous, ...patch, events: [...(previous.events ?? []), ...events] } },
    keys: { ...state.keys, [idempotencyKey]: id },
  });
  return findInvoice(id);
}

function toListItem(invoice: Invoice): InvoiceListItem {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { lines, events, summary, summary_source, ...item } = invoice;
  return item;
}

const awaitsDecision = (invoice: Invoice) => invoice.status === "received" || invoice.status === "verified";

/**
 * A contractor's view of their invoice. Until the officer decides, the sensor result is
 * withheld in the data itself: no verdicts, no evidence, no amounts confirmed, no summary.
 */
function toMine(invoice: Invoice): MyInvoice {
  if (!awaitsDecision(invoice)) return { ...invoice, result: "published" };
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { verified_amount, verification_status, line_counts, summary, summary_source, lines, events, ...core } = invoice;
  return {
    ...core,
    result: "withheld",
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    lines: lines.map(({ verdict, reason, evidence, ...item }) => item),
    events: events.filter((event) => event.type === "received"),
  };
}

function toMineItem(invoice: Invoice): MyInvoiceListItem {
  if (!awaitsDecision(invoice)) return { ...toListItem(invoice), result: "published" };
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { verified_amount, verification_status, line_counts, ...core } = toListItem(invoice);
  return { ...core, result: "withheld" };
}

let eventCounter = 0;

/** An event of the demo, with an id of its own. */
function event(invoice: Invoice, fields: Omit<InvoiceEvent, "id">): InvoiceEvent {
  eventCounter += 1;
  return { id: `${invoice.id}-${fields.type}-${Date.parse(fields.ts)}-${eventCounter}`, ...fields };
}

function delay<T>(value: T): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), LATENCY_MS));
}

/** The advance offer on an approved amount: factoring with a reserve (see FinancingOffer). */
function offerFor(invoice: Invoice, approved: Cents): FinancingOffer | null {
  const financed = min(approved, invoice.verified_amount);
  if (financed <= 0) return null;
  const advance = pct(financed, ADVANCE_RATE);
  const fee = pct(financed, FEE_RATE);
  return {
    id: `fin-${invoice.id}`,
    invoice_id: invoice.id,
    bank: BANK,
    status: "offered",
    financed_amount: financed,
    advance_rate: ADVANCE_RATE,
    fee_rate: FEE_RATE,
    advance_amount: advance,
    fee_amount: fee,
    net_amount: sub(advance, fee),
    reserve_amount: sub(financed, advance),
    // The municipality pays the approved amount to the bank; the bank keeps its advance.
    remainder_amount: sub(approved, advance),
    paid_at: null,
    reference: null,
    remainder_paid_at: null,
    remainder_reference: null,
  };
}

export const mockApi: Api = {
  async getSession() {
    const account = MOCK_ACCOUNTS.find((a) => a.id === readSessionAccount());
    return delay(account ? toSession(account) : null);
  },

  async signIn({ email, password }) {
    const account = MOCK_ACCOUNTS.find(
      (a) => a.email.toLowerCase() === email.trim().toLowerCase() && a.password === password,
    );
    if (!account) return delay(null);
    writeSessionAccount(account.id);
    return delay(toSession(account));
  },

  async signOut() {
    writeSessionAccount(null);
    return delay(undefined);
  },

  async signInAsDemo(role) {
    const account = MOCK_ACCOUNTS.find((a) => a.role === role);
    if (!account) throw new ApiError("not_found", 404, `No demo account for ${role}`);
    writeSessionAccount(account.id);
    return delay(toSession(account));
  },

  async getWorkspace() {
    const workspace: Workspace = {
      city_status: CITY_STATUS,
      synced_at: new Date(Date.now() - SYNC_AGE_MS).toISOString(),
    };
    return delay(workspace);
  },

  async listInvoices() {
    requireRole("officer");
    return delay(allInvoices().map(toListItem));
  },

  async getInvoice(id) {
    requireRole("officer");
    return delay(findInvoice(id));
  },

  async getMyInvoices() {
    const account = requireRole("contractor");
    return delay(
      allInvoices()
        .filter((inv) => inv.contractor.id === account.organisation.id)
        .map(toMineItem),
    );
  },

  async getMyInvoice(id) {
    return delay(toMine(findOwnInvoice(id, requireRole("contractor"))));
  },

  async approveInvoice(id, input, idempotencyKey) {
    requireRole("officer");
    const repeat = alreadyDone(idempotencyKey);
    if (repeat) return delay(repeat);
    const invoice = findInvoice(id);
    if (!awaitsDecision(invoice)) throw new ApiError("conflict", 409, "This invoice has already been decided");
    const amount = input.amount;
    if (!Number.isInteger(amount) || amount <= 0 || amount > invoice.amount) {
      throw new ApiError("invalid", 422, "The amount must be between 0 and the invoice total");
    }
    const note = input.note?.trim() || null;
    if (amount !== invoice.verified_amount && !note) {
      throw new ApiError("invalid", 422, "A note is required when the amount differs from the verified amount");
    }
    const ts = new Date().toISOString();
    return delay(
      update(
        id,
        {
          status: "approved",
          approved_amount: amount,
          note,
          decided_by: OFFICER_NAME,
          decided_at: ts,
          financing: offerFor(invoice, amount),
        },
        [event(invoice, { ts, type: "approved", actor: OFFICER_NAME, amount, note })],
        idempotencyKey,
      ),
    );
  },

  async rejectInvoice(id, input, idempotencyKey) {
    requireRole("officer");
    const repeat = alreadyDone(idempotencyKey);
    if (repeat) return delay(repeat);
    const invoice = findInvoice(id);
    if (!awaitsDecision(invoice)) throw new ApiError("conflict", 409, "An invoice can only be rejected before approval");
    const reason = input.rejectionReason.trim();
    if (!reason) throw new ApiError("invalid", 422, "A reason for rejection is required");
    const ts = new Date().toISOString();
    return delay(
      update(
        id,
        { status: "rejected", rejection_reason: reason, decided_by: OFFICER_NAME, decided_at: ts },
        [event(invoice, { ts, type: "rejected", actor: OFFICER_NAME, amount: null, note: reason })],
        idempotencyKey,
      ),
    );
  },

  async acceptFinancing(offerId, idempotencyKey) {
    const account = requireRole("contractor");
    const repeat = alreadyDone(idempotencyKey);
    if (repeat) return delay(toMine(findOwnInvoice(repeat.id, account)));
    const invoice = allInvoices().find(
      (inv) => inv.financing?.id === offerId && inv.contractor.id === account.organisation.id,
    );
    if (!invoice || !invoice.financing) throw new ApiError("not_found", 404, `Advance offer ${offerId} not found`);
    if (invoice.status !== "approved" || invoice.financing.status !== "offered") {
      throw new ApiError("conflict", 409, "This advance offer is no longer available");
    }
    const now = new Date();
    const ts = now.toISOString();
    const financing: FinancingOffer = {
      ...invoice.financing,
      status: "paid",
      paid_at: ts,
      reference: advanceReference(invoice.number, now.getTime()),
    };
    return delay(
      toMine(
        update(
          invoice.id,
          { status: "financed", financing },
          [event(invoice, { ts, type: "advance_paid", actor: BANK.name, amount: financing.net_amount, note: null })],
          idempotencyKey,
        ),
      ),
    );
  },

  async payInvoice(id, idempotencyKey) {
    requireRole("officer");
    const repeat = alreadyDone(idempotencyKey);
    if (repeat) return delay(repeat);
    const invoice = findInvoice(id);
    if (invoice.status !== "approved" && invoice.status !== "financed") {
      throw new ApiError("conflict", 409, "Only an approved invoice can be paid");
    }
    const now = new Date();
    const ts = now.toISOString();
    const amount = invoice.approved_amount ?? invoice.verified_amount;
    const offer = invoice.status === "financed" ? invoice.financing : null;
    const events = [event(invoice, { ts, type: "paid", actor: OFFICER_NAME, amount, note: null })];
    // With an advance, the payment goes to the bank: it keeps its advance and releases the
    // remainder to the contractor at once. An offer nobody took simply lapses.
    let financing: FinancingOffer | null = null;
    if (offer) {
      financing = {
        ...offer,
        status: "repaid",
        remainder_paid_at: ts,
        remainder_reference: remainderReference(invoice.number, now.getTime()),
      };
      events.push(event(invoice, { ts, type: "remainder_paid", actor: BANK.name, amount: offer.remainder_amount, note: null }));
    }
    return delay(
      update(
        id,
        {
          status: "paid",
          financing,
          payment: {
            amount,
            paid_at: ts,
            payee: offer ? "bank" : "contractor",
            payee_name: offer ? BANK.name : invoice.contractor.name,
            reference: paymentReference(invoice.number, now.getTime()),
          },
        },
        events,
        idempotencyKey,
      ),
    );
  },

  async getPublicSummary(month) {
    const everyPaid = allInvoices().filter((inv) => inv.status === "paid" && inv.payment);
    const months = [...new Set(everyPaid.map((inv) => (inv.payment ? inv.payment.paid_at.slice(0, 7) : "")))].sort();
    const paid = everyPaid.filter((inv) => inv.payment && inv.payment.paid_at.slice(0, 7) === month);
    const order: ServiceType[] = ["lighting", "waste", "camera", "info_screen"];
    const services: PublicServiceTotal[] = order.map((service_type) => ({
      service_type,
      paid_amount: ZERO,
      jobs: 0,
      jobs_confirmed: 0,
    }));
    const payments: PublicPayment[] = [];
    let invoiced = ZERO;
    let verified = ZERO;
    let paidTotal = ZERO;
    let notConfirmed = ZERO;
    let notApproved = ZERO;
    for (const inv of paid) {
      const paidAmount = inv.payment ? inv.payment.amount : ZERO;
      const jobs = inv.lines.reduce((s, l) => s + l.quantity, 0);
      const jobsConfirmed = inv.lines
        .filter((l) => l.verdict === "confirmed")
        .reduce((s, l) => s + l.quantity, 0);
      invoiced = add(invoiced, inv.amount);
      verified = add(verified, inv.verified_amount);
      paidTotal = add(paidTotal, paidAmount);
      // What was not paid, split by why: first what the sensors did not confirm, the rest
      // is what the officer did not approve although the sensors confirmed it.
      const notPaid = sub(inv.amount, paidAmount);
      const bySensors = min(notPaid, sub(inv.amount, inv.verified_amount));
      notConfirmed = add(notConfirmed, bySensors);
      notApproved = add(notApproved, sub(notPaid, bySensors));
      const tile = services.find((s) => s.service_type === inv.service_type);
      if (tile) {
        tile.paid_amount = add(tile.paid_amount, paidAmount);
        tile.jobs = (tile.jobs ?? 0) + jobs;
        tile.jobs_confirmed = (tile.jobs_confirmed ?? 0) + jobsConfirmed;
      }
      payments.push({
        invoice_id: inv.id,
        paid_at: inv.payment ? inv.payment.paid_at : "",
        service_type: inv.service_type,
        contractor_name: inv.contractor.name,
        amount: inv.amount,
        paid_amount: paidAmount,
        jobs,
        jobs_confirmed: jobsConfirmed,
      });
    }
    payments.sort((a, b) => b.paid_at.localeCompare(a.paid_at));
    const summary: PublicSummary = {
      month,
      months,
      city_status: CITY_STATUS,
      city_checked_at: new Date(Date.now() - SYNC_AGE_MS).toISOString(),
      invoiced_amount: invoiced,
      verified_amount: verified,
      paid_amount: paidTotal,
      not_confirmed_amount: notConfirmed,
      not_approved_amount: notApproved,
      services,
      payments,
    };
    return delay(summary);
  },

  async getCityDevices() {
    const account = MOCK_ACCOUNTS.find((a) => a.id === readSessionAccount());
    if (!account) throw new ApiError("unauthenticated", 401, "No session");
    const devices = mockCityDevices();
    if (account.role !== "contractor") return delay({ devices, unlocated: 0 });
    // A contractor's worklist: the devices their own invoices name that are not working.
    const named = new Set(
      allInvoices()
        .filter((inv) => inv.contractor.id === account.organisation.id)
        .flatMap((inv) => inv.lines.map((line) => line.device_id)),
    );
    return delay({ devices: devices.filter((device) => named.has(device.id) && device.state !== "active"), unlocated: 0 });
  },

  async resetDemo() {
    writeState(EMPTY);
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Nothing to clear.
    }
    return delay(undefined);
  },
};
