# Apodeixi backend / frontend API contract

Contract settled on **28 November 2026**, API **0.3.0**. This file applies to
the whole repository. The implemented wire contract is generated in
`docs/openapi.json`; the frontend integration kit is in `integration/frontend/`.
For full examples and configuration see `docs/frontend-contract.md`.

## Working on the repository

- Preserve invoice versions, immutable verification runs, approval publications,
  payment reservations and unknown outcomes. Never clear a lock to retry money.
- Run `make check` and `make frontend-check` after API changes. Update the
  generated OpenAPI, TypeScript schema and synthetic fixtures together.
- Keep secrets, bearer tokens, real bank responses and databases out of Git.
- `frontend/` belongs to the separate UI branch until integration. Align its data
  layer to this contract; do not fabricate successful endpoints to satisfy mocks.
- Keep `docs/boc.md` if present as a user-owned local file; do not stage it by accident.

## Format, language and errors

- Money is **decimal strings in EUR**, e.g. `"680.00"`. Store integer cents.
  Approve/pay inputs also use strings; JSON numbers/floats are rejected.
  Third-party source documents retain their original schema and are not the UI contract.
- UI timestamps are **ISO 8601 UTC** (`Z`/`+00:00`). Work dates, `night`, and
  daily buckets are `YYYY-MM-DD` calendar dates in **Asia/Nicosia**.
  Legacy raw telemetry has epoch milliseconds; use `evidence_panel` for ISO data.
- Send `Accept-Language: en | el` (default en). Responses include
  `Content-Language` and `Vary: Accept-Language`. System summaries, reasons and
  errors are localized. Human notes, source descriptions and names are not machine-translated.
- A language change performs no extra LLM call and never rewrites saved proof.
  New LLM summaries contain both languages; old reports have a deterministic
  localized fallback. Check `summary_source` and `summary_language`.
- Error envelope: `{"error":{"code":"...","message":"...","details":[]?}}`.
  Statuses: 400 invalid action, 401 absent/expired/revoked session, 403 wrong role,
  404 absent or out-of-scope invoice/offer, 409 stale/locked/decided/settled/conflicting
  intent, 422 validation, 429 sign-in limit, 500/502/503 service failure.
- `Idempotency-Key` (8–128 chars) is required for create, approve, reject, pay,
  BoC setup and accept advance. Retain the **same key, body and version** for a retry.
  Reuse returns the same operation, including a later reconciled status; it never
  sends money again. Different input under that key is 409. HTTP 200/202 does not
  mean payment completed; inspect Operation and Payment/FinancingOffer statuses.

## Sessions and organisations

- **Opaque bearer sessions**, not cookies or JWT claims supplied by the browser.
  `POST /api/auth/sign-in {username,password}` returns `access_token`,
  `token_type=bearer`, and session metadata. Send `Authorization: Bearer <token>`.
- `GET /api/auth/session`; `POST /api/auth/sign-out` revokes the current bearer.
  Default expiry: 8 hours. Roles/orgs are assigned from server configuration.
- The server stores only SHA-256 token hashes. Password configuration uses salted
  PBKDF2-SHA256 (600000 iterations). `scripts/hash_password.py` creates hashes.
- There are no auth cookies, so no cookie-CSRF header is used. Use HTTPS outside
  localhost; keep browser bearer tokens in memory, or use an authenticated BFF.
- `X-API-Key` remains supported for existing service/server integrations. Service
  keys and real role keys must never be put in a browser bundle. A bad bearer
  session is not rescued by an accompanying privileged API key.
- Roles: officer (the configured municipality), contractor (one organisation per
  session), service (headless ingestion/verifier). Contractor access is always
  server-scoped; a client-provided contractor_id is not an access-control input.
- `GET /api/me/invoices` and `/api/me/invoices/{id}` are contractor-only.
  Generic `/api/invoices` reads apply the same scope/redaction for contractors.
- Before the officer decision, contractor responses have `verification_withheld=true`:
  verified_amount/summary/line_counts/analysis/verification are null,
  line_verdicts is empty, line.verification/evidence_panel are null. Analysis
  events and internal verification statuses are withheld, including status filters.
  After approve/reject these results can be shown. Another contractor's record is 404.

## Demo isolation

- `POST /api/demo/sign-in {role:officer|contractor}` and officer-only
  `POST /api/demo/reset` exist only in isolated development demo mode.
- They are **not registered** in production or live/mixed provider profiles.
  `APODEIXI_ENVIRONMENT=production` excludes them and requires strong server keys.
  Explicitly enabling demo auth or synthetic financing in production is invalid configuration.
- Reset refuses databases containing real/source-unknown invoices, BoC history or
  unresolved creation history. It preserves auth sessions and never deletes a DB file.
- Bearer clients can represent both demo roles independently in one browser; there
  is no shared cookie session. Do not share one token between role-specific clients.

## Screen reads

- `GET /api/invoices?month=YYYY-MM&status=...&limit=50&offset=0` → page
  `{items,total,limit,offset}`. Officer rows include service_type/service_types,
  line_counts, compact line_verdicts and financed/financing fields.
- `GET /api/invoices/{id}` → full card: lines, current run, evidence panels,
  localized summary, event history and payments. Use local id, not Jinius external_id.
- `GET /api/officer/summary?month=...` → server totals: invoiced, confirmed,
  not_confirmed, no_data, rejected, undecided, unverified. Work month is period.end_date;
  received month is the fallback if no period. Decision totals overlap verification
  totals and must not be stacked as one partition. not_confirmed counts explicit
  negative line verdicts; no_data counts explicit missing-data lines.
  unverified is the entire billed-minus-verified gap, including pending/unknown work.
- `GET /api/workspace` → municipality/contractor names and optional name_el,
  synced_at, city_status, language, financing execution capability.
- city_status describes **saved observed devices**, not every device in the city.
  Unknown/stale data never turns into an invented green status. No upstream call
  is made just to render a header or public monthly totals.
- city_services (workspace and public summary) is a **separate measure**: a saved
  snapshot of the provider's whole catalogue for the four verified services, one
  entry per service with total/active/faulty/silent, scope
  `provider_catalogue_snapshot`, origin and checked_at. The worker takes it every
  `APODEIXI_CITY_SNAPSHOT_MINUTES` (default 15, 0 = off); a GET only reads the saved
  rows. Each device is sorted by its own latest telemetry: a lamp by its last reading
  of the night (lamps are off by day by design), a bin by a fresh level, a camera by
  connectionState, an info screen by state. It judges no invoice line. A refresh in
  which more than 5% of device reads fail is discarded, so an outage is never saved
  as a silent city. Empty until the first snapshot; never hardcode a device count.
- `GET /api/city/devices` is the same snapshot per device, for the map of the workspaces:
  name, service_type, the provider's lat/lon and the state (active/faulty/silent). It
  needs a session and the session decides the scope: an officer gets every device, a
  contractor only the devices the current version of their own invoices names that are
  faulty or silent (`scope` says which). There is no public device list. Counts and
  devices are saved in one transaction and each refresh replaces the devices, so the map
  and the counts always agree and a delisted device leaves the map. A device without
  usable coordinates is counted in `unlocated`, never placed by guess. Read-only: it
  never calls the provider.
- With real sensors the synthetic invoice source does not seed its demo invoice: it
  names synthetic devices. Create invoices on real device IDs instead.
- A Jinius payment whose answer could not be read stays `unknown` and locked, and is
  never resent. The worker settles it from Jinius's own record
  (`WorkflowService.settle_observed_payments`, GET only): exactly one payment on the
  invoice with the reserved amount and currency, first seen after the request and not
  linked to another operation. Zero or several candidates leave it for the officer
  (`/api/operations/{id}/reconcile` with the payment ID). The unreadable answer is saved
  in `operations.response`. Seen on the integration platform on 29 Nov 2026: the payment
  completed there, its reference arrives as `referenceNumber`.
- Public: `GET /api/public/summary?month=...`, `/api/public/months`,
  `/api/public/invoices`. No token required. Paid uses completed published payment
  records, grouped by observed completion month in Asia/Nicosia. Verification and
  approval totals describe the historical publications with payments in that month,
  counted once per publication; they are audit facts, not partitions of paid.
  not_confirmed/no_data use frozen line-verdict amounts; a legacy publication
  without that split contributes only to unverified, never to an invented negative verdict.
- Public responses contain no private source JSON, evidence, TIN/IBAN, internal
  notes or financing payment references. Unknown/pending transfers are not public spending.

## Evidence panels: observations are not invented SLA verdicts

- `line.verification` is the authoritative per-line verdict; `line.evidence_panel`
  is a structured projection of that run's saved telemetry. It never queries the
  sensor platform during a GET and never changes the verdict.
- Lighting: nights are 18:00–06:00 Asia/Nicosia, labelled by evening date.
  Rows contain night, state lit/dark/no_data, nullable watts, sample_count,
  observed_at and UTC start/end. State is **last observed in the window**, not
  proof that the light worked for the entire night. Daytime readings are excluded.
- Current lighting rules use the fresh post-repair reading; they do **not** grade
  every night. Preserve repair_cutoff and platform_state separately from lamp state.
  Missing watts is null, not zero. Never infer disconnected merely from a dark lamp.
- Bins: saved pickups `{ts,level_before,level_after}` and fill_series `{ts,level}`
  for the invoice period. Do not infer a pickup solely from an arbitrary level drop.
- Cameras/info screens: per-day online/offline/no_data observations are available.
  Their SLA verification is not implemented/agreed: **sla_used=null** and
  **rule_supported=false**. Never manufacture a 99% SLA or a confirmed invoice line.
- Missing/incomplete history remains explicit. Raw epoch-ms telemetry is still
  available on restricted evidence APIs for audit; the UI panel uses UTC ISO times.

## Factoring with a reserve

- `financed = min(approved, verified)`; advance = 95% of financed; fee = 1% of
  financed; net_today = advance − fee; reserve = financed − advance.
  Round each money result once to cents with ROUND_HALF_UP.
- For €680: advance €646.00, fee €6.80, net_today **€639.20**,
  reserve **€34.00**, contractor_total **€673.20**. The reserve is not another fee.
- Approved invoice reads persist an immutable local offer snapshot when eligible.
  `GET /api/me/invoices/{id}/financing` / `GET /api/financing/{offer_id}` return it.
  `POST /api/financing/{offer_id}/accept {version}` requires the contractor bearer
  or legacy scoped role key and Idempotency-Key; it returns Operation.
- States: offered → accepted → paid (net advance delivered) → repaid, with
  reserve_released=true and remainder_released equal to reserve. References and
  timestamps are separate for advance, bank repayment and reserve release.
- An advance is not a municipality invoice payment. Invoice.paid_amount remains
  zero until the municipality pays. Once financed, its next payment goes to the
  bank, not directly to the contractor. Partial bank repayment does not release
  the reserve; release happens once, after the financed principal is fully repaid.
- If approved exceeds verified, only the financed tranche goes to the bank;
  a later separate payment can settle the unfinanced approved remainder to the supplier.
- Executable advance/repayment/reserve flow is **synthetic demo only**, enabled by
  `APODEIXI_FINANCING_EXECUTOR=demo`. Otherwise can_accept=false and accept is 503
  financing_unavailable. No live BoC factoring/loan contract is available; do not
  emulate it by sending another Jinius payment or by declaring money received.
- Real PSD2 invoice payment support and Jinius reconciliation remain separate.
