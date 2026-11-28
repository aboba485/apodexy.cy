import createClient from "openapi-fetch";
import type { components, paths } from "./schema";

export type Schemas = components["schemas"];
export type Invoice = Schemas["InvoiceDetail"];
export type InvoicePage = Schemas["InvoicePage"];
export type Operation = Schemas["OperationOut"];
export type Analysis = Schemas["AnalysisOut"];
export type ApiErrorBody = Schemas["ErrorBody"];

export interface ClientOptions {
  /** Backend origin, with no trailing /api: e.g. http://127.0.0.1:8002. */
  baseUrl: string;
  /** Demo key in the local browser; real role keys belong in an authenticated server adapter. */
  apiKey?: string | (() => string | undefined);
  fetch?: typeof globalThis.fetch;
}

/** Every path/body/response is inferred from the actual FastAPI OpenAPI schema. */
export function createApiClient(options: ClientOptions) {
  const client = createClient<paths>({
    baseUrl: options.baseUrl.replace(/\/+$/, ""),
    fetch: options.fetch,
    cache: "no-store",
    credentials: "omit",
  });
  client.use({
    onRequest({ request, schemaPath }) {
      // Public spending never needs a role key, even when reusing an officer client.
      if (!schemaPath.startsWith("/api/public/") && schemaPath !== "/health") {
        const key = typeof options.apiKey === "function" ? options.apiKey() : options.apiKey;
        if (key) request.headers.set("X-API-Key", key);
      }
      return request;
    },
  });
  return client;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: ApiErrorBody["details"];

  constructor(status: number, error: ApiErrorBody) {
    super(error.message);
    this.name = "ApiError";
    this.status = status;
    this.code = error.code;
    this.details = error.details;
  }
}

/** A successful HTTP response may still describe an unknown/failed operation. */
export function requireData<T>(result: { data?: T; error?: unknown; response: Response }): T {
  if (!result.response.ok || result.data === undefined) {
    const envelope = result.error as { error?: ApiErrorBody } | undefined;
    const body = envelope?.error;
    throw new ApiError(result.response.status, body && typeof body.message === "string" ? body : {
      code: "http_error", message: `Request failed (${result.response.status})`,
    });
  }
  return result.data;
}

/** Create once per user intent; retain the same value AND body after an uncertain response. */
export function createIdempotencyKey(action: "approve" | "reject" | "pay" | "create" | "boc"): string {
  return `${action}-${globalThis.crypto.randomUUID()}`;
}

/** Display conversion only. Send monetary values as decimal strings; never recalculate settlement here. */
export function formatMoney(value: string | null, currency = "EUR", locale = "en-CY"): string {
  if (value === null) return "—";
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return "—";
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(numeric);
}
