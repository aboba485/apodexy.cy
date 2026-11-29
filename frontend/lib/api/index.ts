import { asApiError } from "./errors";
import { httpApi } from "./httpApi";
import { announceSessionEnded } from "./sessionEvents";
import type { Api } from "./types";

/**
 * The backend behind the app. The mock is loaded only when the build asks for it.
 * next.config.ts compiles the resolved flag in as a constant ("true" or "false"), and the
 * comparison is spelled out here so the bundler can see it and leave the mock, with its
 * seed data and demo accounts, out of a build that does not use it.
 */
function loadBackend(): Promise<Api> {
  if (process.env.NEXT_PUBLIC_USE_MOCKS === "true") {
    return import("./mock/mockApi").then((module) => module.mockApi);
  }
  return Promise.resolve(httpApi);
}

/** A 401 from these is an answer ("nobody is signed in", "wrong password"), not an ended session. */
const ANSWERS_WITH_401: ReadonlySet<keyof Api> = new Set<keyof Api>(["getSession", "signIn", "signOut"]);

/**
 * Wraps one API method: every failure leaves as an ApiError, its raw detail is logged
 * once here (the UI shows a translated message, never the detail), and a 401 on a call
 * that needs a session tells the app the session has ended.
 */
function guarded<K extends keyof Api>(name: K): Api[K] {
  const wrapped = async (...args: unknown[]) => {
    try {
      const method = (await loadBackend())[name] as (...args: unknown[]) => Promise<unknown>;
      return await method(...args);
    } catch (e) {
      const error = asApiError(e);
      // An unreachable backend is retried by polling: a warning each time is enough.
      (error.code === "network" ? console.warn : console.error)(`[api] ${name}: ${error.code}`, error.message);
      if (error.code === "unauthenticated" && !ANSWERS_WITH_401.has(name)) announceSessionEnded();
      throw error;
    }
  };
  return wrapped as Api[K];
}

export const api: Api = {
  getSession: guarded("getSession"),
  signIn: guarded("signIn"),
  signOut: guarded("signOut"),
  signInAsDemo: guarded("signInAsDemo"),
  getWorkspace: guarded("getWorkspace"),
  listInvoices: guarded("listInvoices"),
  getInvoice: guarded("getInvoice"),
  getMyInvoices: guarded("getMyInvoices"),
  getMyInvoice: guarded("getMyInvoice"),
  approveInvoice: guarded("approveInvoice"),
  rejectInvoice: guarded("rejectInvoice"),
  payInvoice: guarded("payInvoice"),
  acceptFinancing: guarded("acceptFinancing"),
  getPublicSummary: guarded("getPublicSummary"),
  getCityDevices: guarded("getCityDevices"),
  resetDemo: guarded("resetDemo"),
};

export * from "./errors";
export * from "./types";
