/**
 * Real backend implementation. Paths are provisional (see types.ts): only
 * POST /api/financing/{offer_id}/accept is named in app-workflow.md. Everything
 * marked CONTRACT below is settled by AGENTS.md when the backend publishes it.
 */

import { ApiError, codeForStatus } from "./errors";
import type { Api, Invoice, InvoiceListItem, MyInvoice, MyInvoiceListItem, PublicSummary, Session, Workspace } from "./types";
import { decodeMoney, moneyToWire } from "./wire";

const BASE_URL = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000").replace(/\/$/, "");

interface Call {
  method?: "GET" | "POST";
  /** Sent as JSON. */
  body?: unknown;
  headers?: Record<string, string>;
}

/**
 * CONTRACT: CSRF protection for state-changing requests, if sessions are cookies.
 * Return the header the backend expects (for example { "X-CSRF-Token": token }).
 * Empty until the contract names it.
 */
function csrfHeaders(method: string): Record<string, string> {
  void method;
  return {};
}

/** The language of the page, so system-written texts come back in it. */
function languageHeaders(): Record<string, string> {
  const language = typeof document === "undefined" ? "" : document.documentElement.lang;
  return language ? { "Accept-Language": language } : {};
}

/**
 * One request. Headers are merged, never overwritten: defaults, then language and CSRF,
 * then the caller's. Content-Type is sent only with a body. A request that gets no
 * response at all is a "network" error, never a sign-out.
 */
async function call(path: string, { method = "GET", body, headers }: Call = {}): Promise<Response> {
  const merged: Record<string, string> = {
    Accept: "application/json",
    ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    ...languageHeaders(),
    ...(method === "GET" ? {} : csrfHeaders(method)),
    ...headers,
  };
  try {
    return await fetch(`${BASE_URL}${path}`, {
      method,
      headers: merged,
      body: body === undefined ? undefined : JSON.stringify(body),
      // CONTRACT: the session is assumed to be a cookie set by the backend.
      credentials: "include",
      cache: "no-store",
    });
  } catch (e) {
    throw new ApiError("network", 0, e instanceof Error ? e.message : String(e));
  }
}

/** The backend's own words about a failure, for the log only. Accepts { error: { code, message } } or { detail }. */
async function detailOf(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (body && typeof body === "object") {
      const { error, detail } = body as { error?: { code?: unknown; message?: unknown }; detail?: unknown };
      if (error && typeof error === "object") return [error.code, error.message].filter(Boolean).join(": ");
      if (typeof detail === "string") return detail;
    }
  } catch {
    // Body is not JSON.
  }
  return response.statusText;
}

async function request<T>(path: string, options?: Call): Promise<T> {
  const response = await call(path, options);
  if (!response.ok) {
    throw new ApiError(codeForStatus(response.status), response.status, `${response.status} ${await detailOf(response)}`);
  }
  if (response.status === 204) return undefined as T;
  return decodeMoney<T>(await response.json());
}

/** Null instead of an error when the backend answers 401: nobody is signed in, or the password is wrong. */
async function requestOrNull<T>(path: string, options?: Call): Promise<T | null> {
  try {
    return await request<T>(path, options);
  } catch (e) {
    if (e instanceof ApiError && e.code === "unauthenticated") return null;
    throw e;
  }
}

const post = <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
  request<T>(path, { method: "POST", body, headers });

/** Money actions carry their attempt's key, so a repeated request is answered, not executed again. */
const idempotent = (key: string) => ({ "Idempotency-Key": key });

const enc = encodeURIComponent;

/** Demo helpers exist only on the mock: demo mode is never built against the real backend (lib/config.ts). */
const mockOnly = () => Promise.reject(new ApiError("not_found", 404, "demo helpers exist only on the mock"));

export const httpApi: Api = {
  // CONTRACT: auth paths.
  getSession: () => requestOrNull<Session>("/api/auth/session"),
  signIn: (input) => requestOrNull<Session>("/api/auth/sign-in", { method: "POST", body: input }),
  signOut: () => post<void>("/api/auth/sign-out"),
  signInAsDemo: mockOnly,
  getWorkspace: () => request<Workspace>("/api/workspace"),
  listInvoices: () => request<InvoiceListItem[]>("/api/invoices"),
  getInvoice: (id) => request<Invoice>(`/api/invoices/${enc(id)}`),
  // The contractor's own invoices: the session decides whose, the client sends no contractor id.
  getMyInvoices: () => request<MyInvoiceListItem[]>("/api/me/invoices"),
  getMyInvoice: (id) => request<MyInvoice>(`/api/me/invoices/${enc(id)}`),
  approveInvoice: (id, input, key) =>
    post<Invoice>(`/api/invoices/${enc(id)}/approve`, { ...input, amount: moneyToWire(input.amount) }, idempotent(key)),
  rejectInvoice: (id, input, key) => post<Invoice>(`/api/invoices/${enc(id)}/reject`, input, idempotent(key)),
  payInvoice: (id, key) => post<Invoice>(`/api/invoices/${enc(id)}/pay`, undefined, idempotent(key)),
  acceptFinancing: (offerId, key) => post<MyInvoice>(`/api/financing/${enc(offerId)}/accept`, undefined, idempotent(key)),
  getPublicSummary: (month) => request<PublicSummary>(`/api/public/summary?month=${enc(month)}`),
  resetDemo: mockOnly,
};
