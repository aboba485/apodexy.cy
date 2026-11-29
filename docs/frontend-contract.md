# Frontend contract 0.3.0 — 28 November 2026

The teammate's review is implemented in backend code and fixed in [`../AGENTS.md`](../AGENTS.md).
Generated wire types: [`openapi.json`](openapi.json),
[`../integration/frontend/schema.d.ts`](../integration/frontend/schema.d.ts).
The original provisional `frontend/lib/api/types.ts` is not the backend DTO.

## Conventions

Money fields and monetary request amounts are decimal strings (`"680.00"`).
JSON numbers, floats and booleans are rejected for approve/pay amounts. Internal
accounting uses integer cents and ROUND_HALF_UP. Aggregates and factoring are EUR;
the generic invoice still carries its explicit source currency and must never be
silently relabelled. Bank/source transport formats are separate from screen DTOs.

Instants in screen DTOs are ISO 8601 UTC. Work dates, nights and days are local
Asia/Nicosia calendar dates. Legacy raw telemetry uses epoch milliseconds;
`line.evidence_panel` is the ISO presentation for the UI. No implicit browser timezone.

Send `Accept-Language: en | el`. Default and unsupported-language fallback: en.
Regional variants and quality preferences are accepted. Responses set
Content-Language/Vary. System error messages, reasons and summaries are localized.
Human notes, descriptions, organisation names and original source JSON are not translated.
Workspace includes optional name_el. New LLM summaries request both languages in
one call; language changes never trigger a paid model call. Historical reports use
localized deterministic summaries when a translation is absent. `summary_source`
identifies the actual display source (`rules` or `openai`).

Errors: `{"error":{"code":"stale_version","message":"...","details":[]}}`.
Validation details are optional and contain field path/message/type, never the
submitted password or token. Statuses include 400/401/403/404/409/422/429/500/502/503.
401 means sign in again; 403 means wrong role; another organisation's record is 404.
Unknown routes also use the envelope. Internal errors do not return exception text.

Create/approve/reject/pay/accept-advance require Idempotency-Key. Create it once
before sending the user's intent and retain its body/version. A repeated key
returns the original operation, whose state may have been reconciled meanwhile;
it never executes another payment. Different input with the same key is 409.
Treat 202/sending/unknown as explicit states, not as a paid badge or automatic retry.

## Authentication and sessions

Bearer sessions, **no cookies** and no cookie-CSRF header:

| Endpoint | Body / response |
| --- | --- |
| `GET /health` | Public auth capabilities, mode and environment; no user list or credentials |
| `POST /api/auth/sign-in` | `{username,password}` → `{access_token,token_type:"bearer",session}` |
| `GET /api/auth/session` | Current role, organisation, subject, expiry, authentication method |
| `POST /api/auth/sign-out` | Revoke the current bearer; clear the token locally even on failure |
| `POST /api/demo/sign-in` | `{role:"officer"|"contractor"}`; isolated development demo only |
| `POST /api/demo/reset` | Officer-only, isolated development demo; preserves current auth sessions |

Every authenticated call sends `Authorization: Bearer <token>`. Store it in
memory or in an authenticated server-side session/BFF, never a global server
singleton. Two demo roles can use separate client factories in one browser.
The implementation stores only hashes of 256-bit random tokens and revokes them
on sign-out, expiry or password/role/org configuration changes. Sign-in has a
five-failure, five-minute per-user/source limit. Real transport must use HTTPS.

`X-API-Key` remains for existing server/service integrations; keep real keys out
of the frontend bundle. An invalid bearer is not rescued by an API key. Cookie
headers are not an authentication mechanism. See
[OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
and [session guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html).

Password accounts are configured server-side in a private env file:

```sh
.venv/bin/python scripts/hash_password.py
```

Put its output in `APODEIXI_AUTH_USERS_JSON`, for example:

```dotenv
APODEIXI_AUTH_USERS_JSON='[{"username":"officer","password_hash":"<generated hash>","role":"officer","organization_id":"<municipality TIN>"},{"username":"contractor","password_hash":"<generated hash>","role":"contractor","organization_id":"<contractor TIN>"}]'
APODEIXI_SESSION_HOURS=8
APODEIXI_ENVIRONMENT=production
```

Production also requires three distinct strong legacy server keys. Real Jinius
mode still requires its provider configuration. There are no default password
accounts. Demo auth is enabled automatically only for the isolated development
demo; it is absent from runtime routing/OpenAPI in production, live or mixed
provider profiles. Explicitly enabling demo helpers or financing in production
is a configuration error. The committed OpenAPI describes the development
superset and marks demo paths `x-demo-only`; inspect /health.auth.demo_sign_in
before displaying them. Reset refuses real/unknown source history, BoC history
or unresolved invoice creation, and never deletes an entire database file.

## Scoping and contractor redaction

`GET /api/me/invoices` / `/api/me/invoices/{id}` are contractor-only and scope
records by the authenticated organisation. No contractor_id parameter is used.
The generic invoice endpoints apply identical scope and presentation when called
by a contractor. Officer accounts must belong to the configured municipality;
the service role remains headless.

Before approve/reject, contractor responses expose the claim but not the review:

- verification_withheld=true; verified_amount, summary, line_counts, analysis,
  verification and latest_run_id are null;
- line_verdicts is empty; each line's verification and evidence_panel are null;
- verification_status is withheld and internal checking states collapse to received;
- verification events are hidden and status filtering follows that same view.

This applies to list and card, including old `/api/invoices` paths. Staff-only
analysis, source and run APIs cannot bypass it. After the decision, verdicts and
the localized explanation are visible. Historical offer data keeps its invoice_version.

## Screens and aggregates

| Screen | Endpoint and actual fields |
| --- | --- |
| Officer inbox | `GET /api/invoices?month=YYYY-MM`: items,total,limit,offset; contractor string, service_type/service_types, period, decimal amounts, status, verification_status, financed, financing, line_counts, line_verdicts |
| Officer totals | `GET /api/officer/summary?month=YYYY-MM`: totals.invoiced/confirmed/not_confirmed/no_data/rejected/undecided/unverified |
| Officer card | `GET /api/invoices/{id}`: lines with verification/evidence_panel, localized summary, payments and events |
| Officer actions | `/approve {version,amount?,note?}`, `/reject {version,rejection_reason}`, `/pay {version,amount?}` → Operation, then refetch card |
| Contractor | `/api/me/invoices`, `/{id}`, `/{id}/financing`; another organisation is 404 |
| Advance | `GET /api/financing/{offer_id}`, `POST /api/financing/{offer_id}/accept {version}` with contractor session and Idempotency-Key |
| Header | `GET /api/workspace`: municipality/contractor names with name_el, city_status, synced_at, language, financing_execution |
| Map | `GET /api/city/devices`: every device for an officer, a contractor's own faulty or silent devices for a contractor |
| Public | `GET /api/public/summary?month=YYYY-MM`, `/api/public/months`, `/api/public/invoices` |

**Month semantics matter.** Inbox work month is period.end_date, or received
month when absent. Officer rejected/undecided totals are decision measures and
overlap the verification measures. not_confirmed counts explicit negative line
verdicts; no_data counts explicit missing-data lines. unverified is the whole
billed-minus-verified gap (including pending, negative and missing-data work).
For the €850 demo: confirmed €680, not_confirmed €85, no_data €85, unverified €170.
Do not stack these overlapping totals into a single pie.

Public paid is based on completed published payments grouped by their **observed
completion month** in Asia/Nicosia, not the invoice's work month. Other public
totals describe immutable approval publications with payments in that month,
counted once per publication: confirmed=verified, not_confirmed/no_data are the
frozen line-verdict amounts, unverified=billed−verified (or billed if unknown),
not_approved=billed−approved. Legacy immutable publications without the verdict
split contribute only to unverified. These are audit measures, not partitions
of paid. Unknown verification does not count as a negative verdict. No private
unpaid/rejected invoice is exposed to make the public chart match mock data.
Recent payments use public-safe names and timestamps; months lists only actual
published payment months. Historical versions have distinct publication_id.

city_status state is unknown/operational/degraded/unavailable, with counts and
checked_at. Its scope is `saved_observed_devices`, **not all city devices**.
Neither workspace nor public reads fetch new sensor data or invoke OpenAI.

`city_services` (added 29 November 2026) is the catalogue-wide measure the header and
the public hero need: `[{service_type, scope: "provider_catalogue_snapshot", origin,
total, active, faulty, silent, checked_at}]`, in display order, for lighting,
waste_collection, camera and info_screen. It is a snapshot saved by the worker
(`backend/city.py`), read-only for every GET, and empty until the first snapshot.
For lighting, active means lit at the last reading of the night and faulty means dark;
for the other services active means a fresh healthy reading, faulty a fresh reading
that reports a fault, silent no fresh reading. It is not a verification verdict.

`GET /api/city/devices` (29 November 2026; it replaced the short-lived public
`/api/public/devices`) is the same snapshot per device, for a map: `{scope, origin,
checked_at, unlocated, items: [{name, service_type, lat, lon, state}]}`. It needs a
session. For an officer `scope` is `provider_catalogue_snapshot` and the items are every
device. For a contractor `scope` is `contractor_invoiced_not_working` and the items are
only the devices the current version of their own invoices names whose state is faulty
or silent: their worklist, never another contractor's. `state` is active/faulty/silent
with the meanings above. Only devices with coordinates are listed; `unlocated` says how
many of the same scope the provider lists without them.
`origin` and `checked_at` are null and `items` is empty until the first snapshot. The
response changes only when the worker takes a new snapshot (every 15 minutes by
default), so poll it slowly.

## Evidence panels

The authoritative per-line verdict remains line.verification. Each panel is a
projection of that exact saved run; it never reconstructs missing readings.

Lighting rows have night, UTC start_at/end_at, state lit/dark/no_data, nullable
watts, sample_count and observed_at. Night is 18:00–06:00 Asia/Nicosia, labelled
by evening date; DST is respected. Rows can include post-repair observations
through capture. State means the **last observed value**, not uninterrupted
night uptime. repair_cutoff and platform_state are separate. A fresh dark lamp
can be an online device; stale data alone does not prove an explicit offline state.
Current line rules check the fresh post-repair reading, not a per-night SLA.

Bins expose explicit saved pickups with matched timestamps and a decreasing
before/after level, plus the fill_series for the invoice period. A generic fill
drop without a pickup event is not manufactured into a collection.

Camera/info-screen daily observations are returned as online/offline/no_data.
An SLA rule/target has not been agreed or implemented: sla_used=null and
rule_supported=false. Do not hardcode 99% or present these lines as confirmed.
Missing watts remains null. Incomplete/truncated history stays explicit. These
are the two substantive differences from the frontend review's assumptions.

## Factoring and reserve

The model and complete **synthetic** execution are implemented. For €680 financed:

| Field | Value |
| --- | --- |
| financed=min(approved,verified) | `"680.00"` |
| advance=95% | `"646.00"` |
| fee=1% of financed | `"6.80"` |
| net_today=advance−fee | `"639.20"` |
| reserve=financed−advance | `"34.00"` |
| contractor_total=net_today+reserve | `"673.20"` |

Rates are decimal strings. Values are frozen in the offer, with cent rounding.
Approved eligible card reads persist the local quote. Check can_accept rather
than assuming every offered quote is still executable. Acceptance is durable
and idempotent: offered → accepted → paid. The invoice is still unpaid at this
point; the net advance is a separate ledger transfer. Municipality payment then
goes to the bank. Partial repayment leaves the reserve held; only full financed
principal repayment changes to repaid and releases the reserve once.

If approved > verified, the financed tranche goes to the bank first; a separate
subsequent payment settles the unfinanced approved balance to the contractor.
payment.payee/payee_name identify the actual route. Fields include distinct
advance/repayment/reserve references, accepted_at/paid_at/repaid_at,
repaid_amount, remainder_released and reserve_released.

Enable executable demo in the isolated profile with
`APODEIXI_FINANCING_EXECUTOR=demo`. Real bank factoring is **unavailable**:
can_accept=false, execution=unavailable, accept returns 503 financing_unavailable.
No BoC credit/advance facility or real reserve-release API was supplied, so this
implementation never pretends that a real advance was funded. Direct PSD2/Jinius
payments and their pending/unknown recovery remain separate mechanisms.
