/**
 * Real backend implementation. Paths are provisional (see types.ts): only
 * POST /api/financing/{offer_id}/accept is named in app-workflow.md.
 */

import type { Api, Invoice, InvoiceListItem, PublicSummary, Session, Workspace } from "./types";
import { decodeMoney, moneyToWire } from "./wire";

const BASE_URL = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8000").replace(/\/$/, "");

function call(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", Accept: "application/json", ...init?.headers },
    // The session is a cookie set by the backend.
    credentials: "include",
    cache: "no-store",
  });
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await call(path, init);
  if (!response.ok) {
    let detail = "";
    try {
      const body = await response.json();
      detail = typeof body?.detail === "string" ? body.detail : "";
    } catch {
      // Body is not JSON.
    }
    throw new Error(detail || `Request failed (${response.status})`);
  }
  if (response.status === 204) return undefined as T;
  return decodeMoney<T>(await response.json());
}

/** Null instead of an error when the backend answers 401 (not signed in, wrong password). */
async function requestOrNull<T>(path: string, init?: RequestInit): Promise<T | null> {
  const response = await call(path, init);
  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return (await response.json()) as T;
}

const post = <T>(path: string, body?: unknown, headers?: Record<string, string>) =>
  request<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body), headers });

/** Money actions carry their attempt's key, so a repeated request is answered, not executed again. */
const idempotent = (key: string) => ({ "Idempotency-Key": key });

const enc = encodeURIComponent;

export const httpApi: Api = {
  // Auth paths are provisional until the AGENTS.md contract names them.
  getSession: () => requestOrNull<Session>("/api/auth/session"),
  signIn: (input) => requestOrNull<Session>("/api/auth/sign-in", { method: "POST", body: JSON.stringify(input) }),
  signOut: () => post<void>("/api/auth/sign-out"),
  signInAsDemo: (role) => post<Session>("/api/demo/sign-in", { role }),
  getWorkspace: () => request<Workspace>("/api/workspace"),
  listInvoices: () => request<InvoiceListItem[]>("/api/invoices"),
  listContractorInvoices: (contractorId) =>
    request<InvoiceListItem[]>(`/api/invoices?contractor_id=${enc(contractorId)}`),
  getInvoice: (id) => request<Invoice>(`/api/invoices/${enc(id)}`),
  approveInvoice: (id, input, key) =>
    post<Invoice>(`/api/invoices/${enc(id)}/approve`, { ...input, amount: moneyToWire(input.amount) }, idempotent(key)),
  rejectInvoice: (id, input, key) => post<Invoice>(`/api/invoices/${enc(id)}/reject`, input, idempotent(key)),
  payInvoice: (id, key) => post<Invoice>(`/api/invoices/${enc(id)}/pay`, undefined, idempotent(key)),
  acceptFinancing: (offerId, key) => post<Invoice>(`/api/financing/${enc(offerId)}/accept`, undefined, idempotent(key)),
  getPublicSummary: (month) => request<PublicSummary>(`/api/public/summary?month=${enc(month)}`),
  resetDemo: () => post<void>("/api/demo/reset"),
};
