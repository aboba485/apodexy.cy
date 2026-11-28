import { httpApi } from "./httpApi";
import { mockApi } from "./mock/mockApi";
import type { Api } from "./types";

/** Mocks are the default; set NEXT_PUBLIC_USE_MOCKS=false to use the real backend. */
export const USE_MOCKS = process.env.NEXT_PUBLIC_USE_MOCKS !== "false";

export const api: Api = USE_MOCKS ? mockApi : httpApi;

export * from "./types";
