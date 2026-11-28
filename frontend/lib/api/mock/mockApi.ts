/**
 * Stateful mock of the Apodeixi API.
 *
 * The seed is rebuilt deterministically; only the decisions made during the demo
 * (approve / reject / advance / pay) are stored. They are kept in localStorage
 * so that a second browser tab sees them on its next poll, exactly as it would
 * with the real backend.
 */

import { add, min, pct, sub, ZERO, type Cents } from "../../money";
import type {
  Api,
  FinancingOffer,
  Invoice,
  InvoiceEvent,
  InvoiceListItem,
  PublicPayment,
  PublicServiceTotal,
  PublicSummary,
  ServiceType,
  Session,
  Workspace,
} from "../types";
import {
  ADVANCE_RATE,
  BANK_NAME,
  CITY_STATUS,
  MOCK_ACCOUNTS,
  FEE_RATE,
  OFFICER_NAME,
  advanceReference,
  buildSeed,
  paymentReference,
  remainderReference,
} from "./seed";

/** v2: amounts are integer cents. Older stored state is ignored. */
const STORAGE_KEY = "apodeixi-mock-state-v2";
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

function readState(): State {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as State) : EMPTY;
  } catch {
    return memoryFallback;
  }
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

function toSession(account: (typeof MOCK_ACCOUNTS)[number]): Session {
  const { password: _password, role, organisation, ...user } = account;
  void _password;
  return { user, role, organisation };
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
  if (!invoice) throw new Error(`Invoice ${id} not found`);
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
  const { lines, events, summary, ...item } = invoice;
  return item;
}

function delay<T>(value: T): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), LATENCY_MS));
}

function fail(message: string): never {
  throw new Error(message);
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
    if (!account) fail(`No demo account for ${role}.`);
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
    return delay(allInvoices().map(toListItem));
  },

  async listContractorInvoices(contractorId) {
    return delay(
      allInvoices()
        .filter((inv) => inv.contractor.id === contractorId)
        .map(toListItem),
    );
  },

  async getInvoice(id) {
    return delay(findInvoice(id));
  },

  async approveInvoice(id, input, idempotencyKey) {
    const repeat = alreadyDone(idempotencyKey);
    if (repeat) return delay(repeat);
    const invoice = findInvoice(id);
    if (invoice.status !== "verified" && invoice.status !== "received") {
      fail("This invoice has already been decided.");
    }
    const amount = input.amount;
    if (!Number.isInteger(amount) || amount <= 0 || amount > invoice.amount) {
      fail("The amount must be between €0 and the invoice total.");
    }
    const note = input.note?.trim() || null;
    if (amount !== invoice.verified_amount && !note) {
      fail("A note is required when the amount differs from the verified amount.");
    }
    const now = new Date().toISOString();
    return delay(
      update(
        id,
        {
          status: "approved",
          approved_amount: amount,
          note,
          decided_by: OFFICER_NAME,
          decided_at: now,
          financing: offerFor(invoice, amount),
        },
        [{ ts: now, type: "approved", actor: OFFICER_NAME, amount, note }],
        idempotencyKey,
      ),
    );
  },

  async rejectInvoice(id, input, idempotencyKey) {
    const repeat = alreadyDone(idempotencyKey);
    if (repeat) return delay(repeat);
    const invoice = findInvoice(id);
    if (invoice.status !== "verified" && invoice.status !== "received") {
      fail("An invoice can only be rejected before approval.");
    }
    const reason = input.rejectionReason.trim();
    if (!reason) fail("A reason for rejection is required.");
    const now = new Date().toISOString();
    return delay(
      update(
        id,
        { status: "rejected", rejection_reason: reason, decided_by: OFFICER_NAME, decided_at: now },
        [{ ts: now, type: "rejected", actor: OFFICER_NAME, amount: null, note: reason }],
        idempotencyKey,
      ),
    );
  },

  async acceptFinancing(offerId, idempotencyKey) {
    const repeat = alreadyDone(idempotencyKey);
    if (repeat) return delay(repeat);
    const invoice = allInvoices().find((inv) => inv.financing?.id === offerId);
    if (!invoice || !invoice.financing) fail("This advance offer does not exist.");
    if (invoice.status !== "approved" || invoice.financing.status !== "offered") {
      fail("This advance offer is no longer available.");
    }
    const now = new Date();
    const financing: FinancingOffer = {
      ...invoice.financing,
      status: "paid",
      paid_at: now.toISOString(),
      reference: advanceReference(invoice.number, now.getTime()),
    };
    return delay(
      update(
        invoice.id,
        { status: "financed", financing },
        [{ ts: now.toISOString(), type: "advance_paid", actor: BANK_NAME, amount: financing.net_amount, note: null }],
        idempotencyKey,
      ),
    );
  },

  async payInvoice(id, idempotencyKey) {
    const repeat = alreadyDone(idempotencyKey);
    if (repeat) return delay(repeat);
    const invoice = findInvoice(id);
    if (invoice.status !== "approved" && invoice.status !== "financed") {
      fail("Only an approved invoice can be paid.");
    }
    const now = new Date();
    const ts = now.toISOString();
    const amount = invoice.approved_amount ?? invoice.verified_amount;
    const offer = invoice.status === "financed" ? invoice.financing : null;
    const events: InvoiceEvent[] = [{ ts, type: "paid", actor: OFFICER_NAME, amount, note: null }];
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
      events.push({ ts, type: "remainder_paid", actor: BANK_NAME, amount: offer.remainder_amount, note: null });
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
            payee_name: offer ? BANK_NAME : invoice.contractor.name,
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
    for (const inv of paid) {
      const paidAmount = inv.payment ? inv.payment.amount : ZERO;
      const jobs = inv.lines.reduce((s, l) => s + l.quantity, 0);
      const jobsConfirmed = inv.lines
        .filter((l) => l.verdict === "confirmed")
        .reduce((s, l) => s + l.quantity, 0);
      invoiced = add(invoiced, inv.amount);
      verified = add(verified, inv.verified_amount);
      paidTotal = add(paidTotal, paidAmount);
      const tile = services.find((s) => s.service_type === inv.service_type);
      if (tile) {
        tile.paid_amount = add(tile.paid_amount, paidAmount);
        tile.jobs += jobs;
        tile.jobs_confirmed += jobsConfirmed;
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
      invoiced_amount: invoiced,
      verified_amount: verified,
      paid_amount: paidTotal,
      not_paid_amount: sub(invoiced, paidTotal),
      services,
      payments,
    };
    return delay(summary);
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
