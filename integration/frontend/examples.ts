import { createApiClient, requireData } from "./client";
import type { Invoice } from "./client";

// Demo-only browser example. For live mode instantiate this on the authenticated server.
const officer = createApiClient({ baseUrl: "http://127.0.0.1:8002", apiKey: "demo-officer-key" });
const contractor = createApiClient({ baseUrl: "http://127.0.0.1:8002", apiKey: "demo-contractor-key" });
const publicApi = createApiClient({ baseUrl: "http://127.0.0.1:8002" });

export async function listOfficerInvoices(signal?: AbortSignal) {
  // Page.items is the list. Paginate with limit/offset until offset + items.length >= total.
  return requireData(await officer.GET("/api/invoices", {
    params: { query: { limit: 50, offset: 0 } }, signal,
  }));
}

export async function listOwnInvoices(signal?: AbortSignal) {
  // Role scopes the contractor on the server; do not send a mock contractor_id.
  return requireData(await contractor.GET("/api/invoices", { signal }));
}

export async function getInvoice(invoiceId: string, signal?: AbortSignal) {
  return requireData(await officer.GET("/api/invoices/{invoice_id}", {
    params: { path: { invoice_id: invoiceId } }, signal,
  }));
}

export async function approveInvoice(invoice: Invoice, amount: string, note: string | undefined,
  key: string) {
  const operation = requireData(await officer.POST("/api/invoices/{invoice_id}/approve", {
    params: { path: { invoice_id: invoice.id }, header: { "Idempotency-Key": key } },
    body: { version: invoice.version, amount, note },
  }));
  // The caller stores operation.id and refetches the invoice. succeeded is not a paid badge.
  return { operation, key };
}

export async function rejectInvoice(invoice: Invoice, reason: string,
  key: string) {
  return requireData(await officer.POST("/api/invoices/{invoice_id}/reject", {
    params: { path: { invoice_id: invoice.id }, header: { "Idempotency-Key": key } },
    body: { version: invoice.version, rejection_reason: reason },
  }));
}

export async function payInvoice(invoice: Invoice, key: string, amount?: string) {
  // UI must create/retain key before this call. A timeout never causes a fresh /pay here.
  return requireData(await officer.POST("/api/invoices/{invoice_id}/pay", {
    params: { path: { invoice_id: invoice.id }, header: { "Idempotency-Key": key } },
    body: { version: invoice.version, amount },
  }));
}

export async function analyzeInvoice(invoice: Invoice) {
  return requireData(await officer.POST("/api/invoices/{invoice_id}/analyze", {
    params: { path: { invoice_id: invoice.id } }, body: { version: invoice.version, force: false },
  }));
}

export async function pollAnalysis(analysisId: string, signal?: AbortSignal) {
  // Call from a 2–5 second read-only poll; stop at completed/failed/superseded.
  return requireData(await officer.GET("/api/analyses/{analysis_id}", {
    params: { path: { analysis_id: analysisId } }, signal,
  }));
}

export async function pollOperation(operationId: string, signal?: AbortSignal) {
  // unknown needs explicit reconciliation; never auto-repeat a money action.
  return requireData(await officer.GET("/api/operations/{operation_id}", {
    params: { path: { operation_id: operationId } }, signal,
  }));
}

export async function getPublicSpending(signal?: AbortSignal) {
  // There is no monthly /api/public/summary endpoint. Use publication_id as the row key.
  return requireData(await publicApi.GET("/api/public/invoices", {
    params: { query: { limit: 100, offset: 0 } }, signal,
  }));
}
