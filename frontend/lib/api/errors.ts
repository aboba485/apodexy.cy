/**
 * Every failure of the data layer is an ApiError: a code the UI can translate, the HTTP
 * status when there was one, and a raw detail that is logged, never shown.
 */

export type ApiErrorCode =
  | "bad_request" // 400
  | "unauthenticated" // 401: no session, or it has ended
  | "forbidden" // 403: wrong role, or not your data
  | "not_found" // 404
  | "conflict" // 409: already decided, already paid
  | "invalid" // 422: the values were refused
  | "rate_limited" // 429: too many attempts
  | "server" // 5xx
  | "network" // the backend could not be reached at all
  | "unknown";

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  /** HTTP status; 0 when no response arrived. */
  readonly status: number;

  constructor(code: ApiErrorCode, status: number, detail?: string) {
    super(detail ?? code);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
  }

  /** Key of the message shown to the user: messages `errors.<code>`. */
  get messageKey(): ApiErrorCode {
    return this.code;
  }
}

export function codeForStatus(status: number): ApiErrorCode {
  if (status === 400) return "bad_request";
  if (status === 401) return "unauthenticated";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 422) return "invalid";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server";
  return "unknown";
}

/** Anything thrown becomes an ApiError; what is not one already is "unknown". */
export function asApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  return new ApiError("unknown", 0, error instanceof Error ? error.message : String(error));
}
