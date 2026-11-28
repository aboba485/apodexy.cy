import createClient from "openapi-fetch";
import type { components, paths } from "./schema";

export type Schemas = components["schemas"];
export type Invoice = Schemas["InvoiceDetail"];
export type InvoicePage = Schemas["InvoicePage"];
export type Operation = Schemas["OperationOut"];
export type Analysis = Schemas["AnalysisOut"];
export type Session = Schemas["SessionOut"];
export type FinancingOffer = Schemas["FinancingOfferOut"];
export type Language = "en" | "el";
export type ApiErrorBody = Schemas["ErrorBody"];

export interface ClientOptions {
  /** Backend origin, with no trailing /api: e.g. http://127.0.0.1:8002. */
  baseUrl: string;
  /** Demo key in the local browser; real role keys belong in an authenticated server adapter. */
  apiKey?: string | (() => string | undefined);
  /** Keep bearer tokens in memory. Never fall back to a role key after logout. */
  accessToken?: string | (() => string | undefined);
  language?: Language | (() => Language);
  fetch?: typeof globalThis.fetch;
}

/** Every path/body/response is inferred from the actual FastAPI OpenAPI schema. */
export function createApiClient(options: ClientOptions) {
  if (options.apiKey !== undefined && options.accessToken !== undefined) {
    throw new TypeError("Choose bearer authentication or a legacy API key, not both");
  }
  const client = createClient<paths>({
    baseUrl: options.baseUrl.replace(/\/+$/, ""),
    fetch: options.fetch,
    cache: "no-store",
    credentials: "omit",
  });
  client.use({
    onRequest({ request, schemaPath }) {
      request.headers.set("Accept-Language", typeof options.language === "function" ? options.language() : options.language ?? "en");
      // Public spending never needs a role key, even when reusing an officer client.
      if (!schemaPath.startsWith("/api/public/") && schemaPath !== "/health") {
        if (options.accessToken !== undefined) {
          request.headers.delete("X-API-Key");
          const token = typeof options.accessToken === "function" ? options.accessToken() : options.accessToken;
          if (token) request.headers.set("Authorization", `Bearer ${token}`);
          else request.headers.delete("Authorization");
        } else {
          const key = typeof options.apiKey === "function" ? options.apiKey() : options.apiKey;
          if (key) request.headers.set("X-API-Key", key);
        }
      } else {
        request.headers.delete("X-API-Key");
        request.headers.delete("Authorization");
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
export function createIdempotencyKey(action: "approve" | "reject" | "pay" | "create" | "boc" | "accept_advance"): string {
  return `${action}-${globalThis.crypto.randomUUID()}`;
}

/** Display conversion only. Send monetary values as decimal strings; never recalculate settlement here. */
export function formatMoney(value: string | null, currency = "EUR", locale = "en-CY"): string {
  if (value === null) return "—";
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return "—";
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(numeric);
}
