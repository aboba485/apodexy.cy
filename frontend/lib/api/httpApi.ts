/**
 * The real backend (FastAPI, contract 0.3.0: docs/frontend-contract.md at the repo root).
 * This file is transport: paths, headers, the session token, errors. What the answers
 * mean for the screens is decided in backend/adapt.ts.
 *
 * Sessions are bearer tokens: no cookies, so no CSRF header. Money travels as decimal
 * strings. Approve, reject, pay and accept carry the invoice version they were decided on
 * and an Idempotency-Key; they answer with an operation, after which the invoice is read again.
 */

import { toCityDevices, toInvoice, toListItem, toMyInvoice, toMyListItem, toParties, toPublicSummary, toPublicWorkspace, toSession, toWorkspace, type Parties } from "./backend/adapt";
import type {
  CityDevicesDto,
  FinancingDto,
  InvoiceDetailDto,
  InvoicePageDto,
  OperationDto,
  PublicPageDto,
  PublicSummaryDto,
  SessionDto,
  TokenDto,
  WorkspaceDto,
} from "./backend/dto";
import { ApiError, codeForStatus } from "./errors";
import type { Api, Session } from "./types";
import { moneyToWire } from "./wire";

const BASE_URL = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://127.0.0.1:8002").replace(/\/+$/, "");

/** The most the backend returns in one page. Longer lists need paging (see INTEGRATION_REPORT.md). */
const PAGE = 100;

// ------------------------------------------------------------------ the session token

/**
 * The bearer token lives in sessionStorage: it survives a reload, belongs to one tab (an
 * officer tab and a contractor tab stay two people) and is gone when the tab closes.
 * Any script on the page could read it; the stricter home is an httpOnly cookie behind a
 * server-side session, which the backend does not offer yet.
 */
const TOKEN_KEY = "apodeixi-session-token";

function readToken(): string | null {
  return typeof window === "undefined" ? null : window.sessionStorage.getItem(TOKEN_KEY);
}

function writeToken(token: string | null) {
  if (typeof window === "undefined") return;
  if (token === null) window.sessionStorage.removeItem(TOKEN_KEY);
  else window.sessionStorage.setItem(TOKEN_KEY, token);
  parties = null;
  versions.clear();
}

// ------------------------------------------------------------------ transport

interface Call {
  method?: "GET" | "POST";
  /** Sent as JSON. */
  body?: unknown;
  headers?: Record<string, string>;
  /** Public endpoints are called without the token, so a stale one cannot break them. */
  anonymous?: boolean;
}

/** The language of the page, so system-written texts come back in it. */
function languageHeaders(): Record<string, string> {
  const language = typeof document === "undefined" ? "" : document.documentElement.lang;
  return language ? { "Accept-Language": language } : {};
}

/**
 * One request. Headers are merged, never overwritten: defaults, then language and the
 * token, then the caller's. Content-Type is sent only with a body. A request that gets no
 * response at all is a "network" error, never a sign-out.
 */
async function call(path: string, { method = "GET", body, headers, anonymous = false }: Call = {}): Promise<Response> {
  const token = anonymous ? null : readToken();
  const merged: Record<string, string> = {
    Accept: "application/json",
    ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    ...languageHeaders(),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...headers,
  };
  try {
    return await fetch(`${BASE_URL}${path}`, {
      method,
      headers: merged,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "omit",
      cache: "no-store",
    });
  } catch (e) {
    throw new ApiError("network", 0, e instanceof Error ? e.message : String(e));
  }
}

/** The backend's own words about a failure ({ error: { code, message } }), for the log only. */
async function detailOf(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (body && typeof body === "object") {
      const { error } = body as { error?: { code?: unknown; message?: unknown } };
      if (error && typeof error === "object") return [error.code, error.message].filter(Boolean).join(": ");
    }
  } catch {
    // Body is not JSON.
  }
  return response.statusText;
}

async function request<T>(path: string, options?: Call): Promise<T> {
  const response = await call(path, options);
  if (!response.ok) {
    // The backend no longer knows this token: it is of no further use.
    if (response.status === 401 && !options?.anonymous) writeToken(null);
    throw new ApiError(codeForStatus(response.status), response.status, `${response.status} ${await detailOf(response)}`);
  }
  return (await response.json()) as T;
}

const post = <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
  request<T>(path, { method: "POST", body, headers });

/** Money actions carry their attempt's key, so a repeated request is answered, not executed again. */
const idempotent = (key: string) => ({ "Idempotency-Key": key });

const enc = encodeURIComponent;

// ------------------------------------------------------------------ what one session remembers

/** The organisations of this session's workspace: the invoices name the customer through them. */
let parties: Promise<Parties> | null = null;

/** Reads the workspace and remembers its organisations. */
async function readWorkspace(): Promise<WorkspaceDto> {
  const workspace = await request<WorkspaceDto>("/api/workspace");
  parties = Promise.resolve(toParties(workspace));
  return workspace;
}

function knownParties(): Promise<Parties> {
  if (parties === null) {
    const reading = request<WorkspaceDto>("/api/workspace").then(toParties);
    parties = reading;
    // A failed read is not remembered: the next call asks again.
    reading.catch(() => {
      if (parties === reading) parties = null;
    });
  }
  return parties;
}

/** The version of each invoice as last read: a decision is sent for the version the user saw. */
const versions = new Map<string, number>();

function remember<T extends { id: string; version: number }>(invoice: T): T {
  versions.set(invoice.id, invoice.version);
  return invoice;
}

const readInvoice = async (id: string) => remember(await request<InvoiceDetailDto>(`/api/invoices/${enc(id)}`));
const readMyInvoice = async (id: string) => remember(await request<InvoiceDetailDto>(`/api/me/invoices/${enc(id)}`));

/**
 * A decision on an invoice: sent for the version on screen, answered with an operation,
 * then the invoice is read again and that is the result. An operation that failed is an
 * error; one still in flight ("sending", "unknown") is not repeated: the invoice shows
 * what is known and polling follows it.
 */
async function decide(id: string, action: "approve" | "reject" | "pay", body: Record<string, unknown>, key: string) {
  const version = versions.get(id) ?? (await readInvoice(id)).version;
  const operation = await post<OperationDto>(`/api/invoices/${enc(id)}/${action}`, { version, ...body }, idempotent(key));
  if (operation.status === "failed") throw new ApiError("server", 502, `${action} failed: ${operation.error ?? "no reason given"}`);
  return toInvoice(await readInvoice(id), await knownParties());
}

async function sessionFrom(dto: SessionDto): Promise<Session | null> {
  const session = toSession(dto, toParties(await readWorkspace()));
  // A role with no screens here (a service account) is not a session of this app.
  if (session === null) writeToken(null);
  return session;
}

/** Demo helpers exist only on the mock: demo mode is never built against the real backend (lib/config.ts). */
const mockOnly = () => Promise.reject(new ApiError("not_found", 404, "demo helpers exist only on the mock"));

export const httpApi: Api = {
  async getSession() {
    if (readToken() === null) return null;
    try {
      return await sessionFrom(await request<SessionDto>("/api/auth/session"));
    } catch (e) {
      if (e instanceof ApiError && e.code === "unauthenticated") return null;
      throw e;
    }
  },

  /** The backend signs in by username; the form's one field carries it. */
  async signIn({ email, password }) {
    writeToken(null);
    let granted: TokenDto;
    try {
      granted = await request<TokenDto>("/api/auth/sign-in", { method: "POST", body: { username: email, password }, anonymous: true });
    } catch (e) {
      // 401 here is an answer: the username or the password is wrong.
      if (e instanceof ApiError && e.code === "unauthenticated") return null;
      throw e;
    }
    writeToken(granted.access_token);
    return sessionFrom(granted.session);
  },

  async signOut() {
    try {
      await post<unknown>("/api/auth/sign-out");
    } catch (e) {
      // The token is dropped here whatever the backend says; an unreachable backend still means signed out locally.
      if (!(e instanceof ApiError)) throw e;
    } finally {
      writeToken(null);
    }
  },

  signInAsDemo: mockOnly,

  /** With a session, the workspace. Without one, the platform status that the public summary carries. */
  async getWorkspace() {
    if (readToken() !== null) return toWorkspace(await readWorkspace());
    return toPublicWorkspace(await request<PublicSummaryDto>("/api/public/summary", { anonymous: true }));
  },

  async listInvoices() {
    const [page, known] = await Promise.all([request<InvoicePageDto>(`/api/invoices?limit=${PAGE}`), knownParties()]);
    return page.items.map((item) => toListItem(remember(item), known));
  },

  async getInvoice(id) {
    const [invoice, known] = await Promise.all([readInvoice(id), knownParties()]);
    return toInvoice(invoice, known);
  },

  // The contractor's own invoices: the session decides whose, the client sends no contractor id.
  async getMyInvoices() {
    const [page, known] = await Promise.all([request<InvoicePageDto>(`/api/me/invoices?limit=${PAGE}`), knownParties()]);
    return page.items.map((item) => toMyListItem(remember(item), known));
  },

  async getMyInvoice(id) {
    const [invoice, known] = await Promise.all([readMyInvoice(id), knownParties()]);
    return toMyInvoice(invoice, known);
  },

  approveInvoice: (id, input, key) =>
    decide(id, "approve", { amount: moneyToWire(input.amount), ...(input.note ? { note: input.note } : {}) }, key),

  rejectInvoice: (id, input, key) => decide(id, "reject", { rejection_reason: input.rejectionReason }, key),

  payInvoice: (id, key) => decide(id, "pay", {}, key),

  /** The offer names its invoice and the version it was quoted for; the answer is the contractor's invoice, read again. */
  async acceptFinancing(offerId, key) {
    const offer = await request<FinancingDto>(`/api/financing/${enc(offerId)}`);
    const operation = await post<OperationDto>(`/api/financing/${enc(offerId)}/accept`, { version: offer.invoice_version }, idempotent(key));
    if (operation.status === "failed") throw new ApiError("server", 502, `advance failed: ${operation.error ?? "no reason given"}`);
    return toMyInvoice(await readMyInvoice(offer.invoice_id), await knownParties());
  },

  /** The month's totals, and the published invoices for the amount each payment was billed for. */
  async getPublicSummary(month) {
    const [summary, invoices] = await Promise.all([
      request<PublicSummaryDto>(`/api/public/summary?month=${enc(month)}`, { anonymous: true }),
      request<PublicPageDto>(`/api/public/invoices?limit=${PAGE}`, { anonymous: true }),
    ]);
    return toPublicSummary(summary, invoices.items);
  },

  async getCityDevices() {
    return toCityDevices(await request<CityDevicesDto>("/api/public/devices", { anonymous: true }));
  },

  resetDemo: mockOnly,
};
