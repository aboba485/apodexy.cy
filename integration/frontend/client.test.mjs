import assert from "node:assert/strict";
import test from "node:test";
import { ApiError, createApiClient, createIdempotencyKey, formatMoney, requireData } from "./.test-build/client.js";
import { createFrontendSession } from "./.test-build/examples.js";

test("authenticated reads preserve decimal strings and page shape", async () => {
  const client = createApiClient({ baseUrl: "http://backend.test/", apiKey: "demo-officer-key",
    fetch: async (request) => {
      assert.equal(request.url, "http://backend.test/api/invoices?limit=50&offset=0");
      assert.equal(request.headers.get("X-API-Key"), "demo-officer-key");
      assert.equal(request.cache, "no-store");
      return Response.json({ items: [{ amount: "850.00", verified_amount: null }], total: 1, limit: 50, offset: 0 });
    },
  });
  const page = requireData(await client.GET("/api/invoices", { params: { query: { limit: 50, offset: 0 } } }));
  assert.equal(page.items[0].amount, "850.00");
  assert.equal(page.items[0].verified_amount, null);
});

test("unknown money operation is preserved, with no automatic retry", async () => {
  let calls = 0;
  const client = createApiClient({ baseUrl: "http://backend.test", apiKey: "demo-officer-key",
    fetch: async (request) => {
      calls++;
      assert.equal(request.headers.get("Idempotency-Key"), "pay-stable-intent-001");
      assert.deepEqual(await request.json(), { version: 3, amount: "680.00" });
      return Response.json({ id: "operation", status: "unknown", action: "pay" }, { status: 202 });
    },
  });
  const operation = requireData(await client.POST("/api/invoices/{invoice_id}/pay", {
    params: { path: { invoice_id: "invoice" }, header: { "Idempotency-Key": "pay-stable-intent-001" } },
    body: { version: 3, amount: "680.00" },
  }));
  assert.equal(operation.status, "unknown");
  assert.equal(calls, 1);
});

test("FastAPI error envelope retains stale-version and validation details", async () => {
  const details = [{ field: ["body", "version"], message: "Field required", type: "missing" }];
  for (const [status, code] of [[401, "unauthorized"], [403, "forbidden"], [409, "stale_version"], [422, "validation_error"]]) {
    const client = createApiClient({ baseUrl: "http://backend.test", fetch: async () => Response.json({
      error: { code, message: "Backend explanation", details },
    }, { status }) });
    const result = await client.GET("/api/invoices");
    assert.throws(() => requireData(result), (error) => error instanceof ApiError &&
      error.status === status && error.code === code && error.message === "Backend explanation" &&
      error.details[0].field[1] === "version");
  }
});

test("public spending does not transmit a configured officer key", async () => {
  const client = createApiClient({ baseUrl: "http://backend.test", apiKey: "demo-officer-key",
    fetch: async (request) => {
      assert.equal(request.headers.has("X-API-Key"), false);
      return Response.json({ items: [], total: 0, limit: 50, offset: 0 });
    },
  });
  assert.equal(requireData(await client.GET("/api/public/invoices")).total, 0);
});

test("network failure leaves the retry decision with the user", async () => {
  let calls = 0;
  const client = createApiClient({ baseUrl: "http://backend.test", fetch: async () => {
    calls++; throw new TypeError("network unavailable");
  } });
  await assert.rejects(client.GET("/api/invoices"), TypeError);
  assert.equal(calls, 1);
});

test("display distinguishes unverified null from verified zero", () => {
  assert.equal(formatMoney(null), "—");
  assert.notEqual(formatMoney("0.00"), "—");
  const key = createIdempotencyKey("pay");
  assert.ok(key.startsWith("pay-") && key.length <= 128 && key.length >= 8);
});

test("bearer and language getters follow rotation and logout without key fallback", async () => {
  let token = "synthetic-session-a", lang = "en";
  const observed = [];
  const client = createApiClient({ baseUrl: "http://backend.test", accessToken: () => token,
    language: () => lang, fetch: async (request) => {
      observed.push([request.headers.get("Authorization"), request.headers.get("Accept-Language")]);
      assert.equal(request.headers.has("X-API-Key"), false);
      assert.equal(request.credentials, "omit");
      return Response.json({ role: "officer" });
    },
  });
  await client.GET("/api/auth/session");
  token = "synthetic-session-b"; lang = "el";
  await client.GET("/api/auth/session");
  token = undefined;
  await client.GET("/api/auth/session");
  assert.deepEqual(observed, [["Bearer synthetic-session-a", "en"], ["Bearer synthetic-session-b", "el"], [null, "el"]]);
  assert.throws(() => createApiClient({ baseUrl: "http://backend.test", apiKey: "key", accessToken: "token" }), TypeError);
});

test("public and health requests strip bearer credentials", async () => {
  const client = createApiClient({ baseUrl: "http://backend.test", accessToken: "synthetic-session",
    fetch: async (request) => {
      assert.equal(request.headers.has("Authorization"), false);
      assert.equal(request.headers.has("X-API-Key"), false);
      return Response.json({});
    },
  });
  await client.GET("/health");
  await client.GET("/api/public/summary");
  await client.GET("/api/public/months");
});

test("two role factories keep independent sessions in one browser", async (t) => {
  t.mock.method(globalThis, "fetch", async (request) => {
    const path = new URL(request.url).pathname;
    if (path === "/api/demo/sign-in") {
      const { role } = await request.json();
      assert.equal(request.headers.has("Authorization"), false);
      return Response.json({ access_token: `synthetic-${role}`, session: { role } });
    }
    const token = request.headers.get("Authorization");
    if (!token) return Response.json({ error: { code: "unauthorized", message: "Sign in" } }, { status: 401 });
    if (path === "/api/auth/sign-out") return Response.json({ status: "signed_out" });
    return Response.json({ role: token.endsWith("officer") ? "officer" : "contractor" });
  });
  const officer = createFrontendSession("http://backend.test");
  const contractor = createFrontendSession("http://backend.test");
  await officer.demoSignIn("officer");
  await contractor.demoSignIn("contractor");
  assert.equal((await officer.session()).role, "officer");
  assert.equal((await contractor.session()).role, "contractor");
  await officer.signOut();
  await assert.rejects(officer.session(), (error) => error.code === "unauthorized");
  assert.equal((await contractor.session()).role, "contractor");
});
