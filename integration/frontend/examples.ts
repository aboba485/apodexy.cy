import { createApiClient, requireData } from "./client.js";
import type { Invoice, Language } from "./client.js";

/** One factory per browser actor / authenticated server request; no global token singleton. */
export function createFrontendSession(baseUrl = "http://127.0.0.1:8002",
  language: Language | (() => Language) = "en") {
  let token: string | undefined;
  const guest = createApiClient({ baseUrl, language });
  const api = createApiClient({ baseUrl, language, accessToken: () => token });
  return {
    api,
    async signIn(username: string, password: string) {
      token = undefined;
      const data = requireData(await guest.POST("/api/auth/sign-in", { body: { username, password } }));
      token = data.access_token;
      return data.session;
    },
    async demoSignIn(role: "officer" | "contractor") {
      // Only show this when GET /health.auth.demo_sign_in is true.
      token = undefined;
      const data = requireData(await guest.POST("/api/demo/sign-in", { body: { role } }));
      token = data.access_token;
      return data.session;
    },
    async session() { return requireData(await api.GET("/api/auth/session")); },
    async signOut() {
      try { return requireData(await api.POST("/api/auth/sign-out")); }
      finally { token = undefined; }
    },
    async health() { return requireData(await guest.GET("/health")); },
    async workspace() { return requireData(await api.GET("/api/workspace")); },
    async listInvoices(month?: string, signal?: AbortSignal) {
      return requireData(await api.GET("/api/invoices", {
        params: { query: { month, limit: 50, offset: 0 } }, signal,
      }));
    },
    async listOwnInvoices(month?: string, signal?: AbortSignal) {
      // Organisation comes from the session, never a mock contractor_id.
      return requireData(await api.GET("/api/me/invoices", {
        params: { query: { month, limit: 50, offset: 0 } }, signal,
      }));
    },
    async getInvoice(invoiceId: string, signal?: AbortSignal) {
      return requireData(await api.GET("/api/invoices/{invoice_id}", {
        params: { path: { invoice_id: invoiceId } }, signal,
      }));
    },
    async getOwnInvoice(invoiceId: string, signal?: AbortSignal) {
      return requireData(await api.GET("/api/me/invoices/{invoice_id}", {
        params: { path: { invoice_id: invoiceId } }, signal,
      }));
    },
    async approveInvoice(invoice: Invoice, amount: string, note: string | undefined, key: string) {
      return requireData(await api.POST("/api/invoices/{invoice_id}/approve", {
        params: { path: { invoice_id: invoice.id }, header: { "Idempotency-Key": key } },
        body: { version: invoice.version, amount, note },
      }));
    },
    async rejectInvoice(invoice: Invoice, reason: string, key: string) {
      return requireData(await api.POST("/api/invoices/{invoice_id}/reject", {
        params: { path: { invoice_id: invoice.id }, header: { "Idempotency-Key": key } },
        body: { version: invoice.version, rejection_reason: reason },
      }));
    },
    async payInvoice(invoice: Invoice, key: string, amount?: string) {
      return requireData(await api.POST("/api/invoices/{invoice_id}/pay", {
        params: { path: { invoice_id: invoice.id }, header: { "Idempotency-Key": key } },
        body: { version: invoice.version, amount },
      }));
    },
    async analyzeInvoice(invoice: Invoice) {
      return requireData(await api.POST("/api/invoices/{invoice_id}/analyze", {
        params: { path: { invoice_id: invoice.id } }, body: { version: invoice.version, force: false },
      }));
    },
    async pollAnalysis(analysisId: string, signal?: AbortSignal) {
      return requireData(await api.GET("/api/analyses/{analysis_id}", {
        params: { path: { analysis_id: analysisId } }, signal,
      }));
    },
    async pollOperation(operationId: string, signal?: AbortSignal) {
      // Read-only poll. unknown never causes another money request.
      return requireData(await api.GET("/api/operations/{operation_id}", {
        params: { path: { operation_id: operationId } }, signal,
      }));
    },
    async officerSummary(month?: string) {
      return requireData(await api.GET("/api/officer/summary", { params: { query: { month } } }));
    },
    async financing(invoiceId: string) {
      return requireData(await api.GET("/api/me/invoices/{invoice_id}/financing", {
        params: { path: { invoice_id: invoiceId } },
      }));
    },
    async acceptAdvance(offerId: string, version: number, key: string) {
      return requireData(await api.POST("/api/financing/{offer_id}/accept", {
        params: { path: { offer_id: offerId }, header: { "Idempotency-Key": key } }, body: { version },
      }));
    },
    async publicSummary(month?: string) {
      return requireData(await guest.GET("/api/public/summary", { params: { query: { month } } }));
    },
    async publicMonths() { return requireData(await guest.GET("/api/public/months")); },
    async resetDemo() {
      // This route is absent in production. Demo reset preserves the actor's session.
      return requireData(await api.POST("/api/demo/reset"));
    },
  };
}
