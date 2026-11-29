# Frontend and backend integration report

Written 29 November 2026, 00:20 (Nicosia). Branch `integration/frontend-backend`.

## Look at the result

| What | Address |
|---|---|
| Frontend (production build, real backend, no mocks) | http://localhost:3000 |
| Backend API | http://127.0.0.1:8002 (Swagger: http://127.0.0.1:8002/docs) |
| Backend worker | running beside the API, same profile and database |

Sign in on http://localhost:3000/en/login with one of three local test accounts: `officer`,
`contractor`, `other-contractor`. Their passwords are in
`C:\Users\arsen\apodexy-integration\data\integration-accounts.json` (git-ignored, generated for
this run, not real credentials). Use two browser tabs for officer and contractor: each tab has
its own session.

The demo invoice is fresh (awaiting a decision). To get a fresh one again, call
`POST /api/demo/reset` in Swagger as an officer; the invoice gets a new id each time.

**The work is in a separate git worktree: `C:\Users\arsen\apodexy-integration`.** See "State of
the main checkout" below for why.

## Summary

- The whole flow works live against the real backend in English and in Greek: officer inbox →
  invoice (€850 → €680) → Approve → contractor → Get paid today (€639.20) → officer pays the
  bank → remainder €34.00 → public page. 34 of 34 checks pass in each language.
- All adaptation is in the data layer. The screens changed only where the backend has no data.
- Nothing in the backend was modified. Nothing was pushed. `feature/arseny` and `main` are untouched.
- No gap blocks the demo flow. Two change how it looks: the backend has no device counts per
  service (no "425 sensors" and no device grid on the public page), and the demo data holds one
  lighting invoice only (bins, cameras and info screens cannot be shown live).
- **Needs your attention:** the main checkout `C:\Users\arsen\apodexy.cy` was found on
  `feature/ivan` with about 9,900 build and cache files staged. I did not touch it.

## Timeline

| When (28–29 Nov, Nicosia) | What |
|---|---|
| 23:23 | Prompt received. Step 0: processes cleaned up. |
| 23:25 | `git fetch --all --prune`. Backend branch `origin/codex/backend-agent` found. |
| 23:27 | Worktree and branch `integration/frontend-backend` created from it. |
| 23:29 | Backend running locally (API and worker). Phase A: every endpoint probed over HTTP. |
| 23:34 | `feature/arseny` merged in (commit `297a6ec`). |
| 23:43 | First full live run in English: 34/34. |
| 23:45 | Adapter committed (`f577833`). Greek: 34/34. |
| 23:52 | Backend stopped and started under the app: 8/8. |
| 00:01 | Mock mode re-checked on this branch: 70/70 in each language. |
| 00:14 | Final build; live runs repeated: 34/34 in each language. |

Backend commit integrated: `4befc11c2a8201d0d503fb3c7600a1bdd1bd346f`, 28 Nov 2026 21:59:38 +0200,
Ivan Vinogradov, "feat: settle frontend API contract with scoped sessions and reserve factoring".
The branch has 16 commits that `feature/arseny` does not have.

## Branches and commits

- `integration/frontend-backend`, created from `origin/codex/backend-agent` (`4befc11`), local only.
  - `297a6ec` Merge `feature/arseny` (`80652b7`, pass 5 complete) into the backend branch.
  - `f577833` httpApi against the real backend (contract 0.3.0).
  - the commit that adds this report, the documentation and the screenshots.
- `feature/arseny` is unchanged at `80652b7`. It is already on origin at that commit; that push
  was not made by this session.
- `main` and `codex/backend-agent` are untouched. Nothing was pushed, rebased or reset.

## What works live

Checked in a headless browser against the running backend, in English and in Greek
(34 checks per language, plus 8 for the backend going away).

| Step | Result |
|---|---|
| Sign-in | The guard asks for a sign-in and remembers the page. A wrong password says so. The officer signs in with a password and returns to the inbox. No demo controls and no demo footer. |
| Officer inbox | The backend's invoice `DEMO-2026-0042`, €850.00 → €680.00, "Needs review". The header shows the organisation from the backend workspace and the signed-in user. |
| Officer card | "Confirmed €680 of €850". Night panel drawn from the backend's per-night evidence (10 devices). The summary and the reason under each line come from the backend in the page's language. The amount to pay starts at €680.00. |
| Contractor before the decision | Sees the invoice and its lines, but no confirmed amount, no verdicts and no evidence (the backend withholds them). |
| Approve | The order is sealed, "Approved, awaiting payment", focus moves to the order heading. Sent with the invoice version and an Idempotency-Key. |
| Get paid today | Within one poll the contractor sees €639.20 today, €34.00 when the municipality pays, €673.20 in all, fee €6.80. A confirmation step, then "Advance of €639.20 paid by Bank of Cyprus". |
| Officer pays | Within one poll: financed, the payee is the bank, the bank keeps €646.00 and passes on €34.00. A confirmation step, then "Paid" with the bank's reference. |
| Public page | Within one poll: "In November, Nicosia paid €680 to contractors. €170 of claimed work wasn't confirmed by sensors, so it wasn't paid." The payment row shows €680 paid of €850. No red. |
| Contractor after payment | "Remainder €34.00 paid by Bank of Cyprus", "You received €673.20 in all". |
| Wrong role | A contractor on an officer page is told so and stays signed in. |
| Sign-out | Opens a plain login page; the guard asks again afterwards. |
| Another contractor | Their list is empty; the demo invoice is "Invoice not found." (the backend answers 404). |
| Backend stopped | "Server not reachable. Retrying…", the list stays on screen, the user stays signed in, a reload does not send them to sign in. The public page keeps its heading and says "Figures are temporarily unavailable". When the backend returns the page recovers by itself. |
| Session ended on the backend | The next poll gets 401: the login page opens with the page remembered and "Your session has ended. Sign in again."; signing in returns to the page. |

Sessions are bearer tokens kept per tab, not cookies, so one browser profile with separate tabs
was enough; separate profiles were not needed.

Screenshots from the final run are in `integration-report/`: the officer card
([English](integration-report/2-officer-card-en.png), [Greek](integration-report/2-officer-card-el.png)),
the public page ([English](integration-report/5-public-en.png), [Greek](integration-report/5-public-el.png)),
and the inbox, the advance offer, the paid card, the contractor's paid invoice and the
"Server not reachable" state.

## Gap table

| Frontend `Api` method | Backend endpoint | Status | Notes |
|---|---|---|---|
| `getSession` | `GET /api/auth/session` + `GET /api/workspace` | adapt in frontend | The session has a role, an organisation id and a subject, no person or organisation name. The name is the subject; the organisation comes from the workspace. |
| `signIn` | `POST /api/auth/sign-in` | adapt in frontend | Username, not email. Bearer token in the answer. 401 is "wrong credentials", 429 is "too many attempts". |
| `signOut` | `POST /api/auth/sign-out` | match | The token is dropped locally whatever the answer. |
| `signInAsDemo` | `POST /api/demo/sign-in` | not used | The backend has it; the frontend keeps demo mode on mocks only (a decision from pass 5). |
| `resetDemo` | `POST /api/demo/reset` | not used | Same. |
| `getWorkspace` | `GET /api/workspace`; `GET /api/public/summary` without a session | differs in meaning | No device counts per service; needs a session. |
| `listInvoices` | `GET /api/invoices?limit=100` | adapt in frontend | Page envelope, contractor as a string, `period`, `created_at`, ten statuses, no payments in the list. |
| `getInvoice` | `GET /api/invoices/{id}` | adapt in frontend | Lines with `verification` and `evidence_panel`, `payments[]`, `events[]`. |
| `getMyInvoices` | `GET /api/me/invoices?limit=100` | adapt in frontend | Scoped by the session. Redaction before the decision matches what the frontend expected. |
| `getMyInvoice` | `GET /api/me/invoices/{id}` | adapt in frontend | Another organisation's invoice is 404. |
| `approveInvoice` | `POST /api/invoices/{id}/approve` | adapt in frontend | Needs `version`; amount as a decimal string; answers with an operation, then the card is read again. |
| `rejectInvoice` | `POST /api/invoices/{id}/reject` | adapt in frontend | `{version, rejection_reason}`. |
| `payInvoice` | `POST /api/invoices/{id}/pay` | adapt in frontend | `{version}`. |
| `acceptFinancing` | `GET /api/financing/{offer_id}`, then `POST .../accept` | adapt in frontend | The offer is read first for its invoice and version. Works only with the synthetic executor. |
| `getPublicSummary` | `GET /api/public/summary?month=` + `GET /api/public/invoices` | differs in meaning | Overlapping measures recombined; no jobs; no device counts. |

The points you asked about:

| Point | Backend | Status |
|---|---|---|
| Money format | Decimal strings (`"680.00"`); JSON numbers are refused | adapt in frontend (cents inside, strings on the wire) |
| Error shape | `{"error":{"code","message","details"}}` | match |
| Idempotency | `Idempotency-Key` required on approve, reject, pay, accept; a repeat returns the first operation | match |
| `Accept-Language` | `en` or `el`; summaries and reasons come back localized | match |
| Session model and roles | Bearer tokens, no cookies, no CSRF; roles officer, contractor, service | adapt in frontend |
| Contractor data scoped by session | `/api/me/invoices`; another organisation is 404 | match |
| Per-night light evidence | `evidence_panel.nights[]` with `night`, `state`, `watts` (null in the demo) | match |
| Bin pickups | `evidence_panel.pickups[]`, `fill_series[]` | mapped, not seen live (no bin invoice in the demo data) |
| Camera and screen days | `evidence_panel.days[]`; no SLA rule (`rule_supported: false`) | mapped, not seen live |
| Public month totals | Present, as overlapping audit measures | differs in meaning |
| `city_status` | One aggregate over observed devices | missing per service |
| `workspace` | Names, platform status, sync time; needs a session | adapt in frontend |
| Financing with reserve | €680.00 financed, €646.00 advance, €6.80 fee, €639.20 today, €34.00 reserve, €673.20 in all | match (synthetic executor) |

## Backend gaps for the teammate

Most important first. None of them breaks the demo flow. The first two change what the demo shows.

### 1. Device counts per service (changes the demo picture)

`city_status` in `GET /api/workspace` and `GET /api/public/summary` is one aggregate over the
devices the backend has observed (ten in the demo). The header chip ("425 sensors in use") and
the public hero (one glyph per device, four services) need counts per service. Today the header
reads "Smart Nicosia connected · synced 2 min ago" and the public page shows its heading
without a count or a grid. Expected, in both endpoints:

```json
"city_status": [
  { "service_type": "lighting", "total": 240, "active": 214, "faulty": 3, "silent": 23 },
  { "service_type": "waste_collection", "total": 139, "active": 92, "faulty": 0, "silent": 47 },
  { "service_type": "camera", "total": 31, "active": 31, "faulty": 0, "silent": 0 },
  { "service_type": "info_screen", "total": 15, "active": 15, "faulty": 0, "silent": 0 }
]
```

### 2. Demo data for the other three services (changes the demo picture)

The demo profile seeds one lighting invoice. There is no bin, camera or info-screen invoice, so
those evidence views (fill charts with pickups, uptime strips) cannot be shown on real data and
were not tested live. Cameras and info screens also have no rule yet (`rule_supported: false`).
Needed: at least one seeded invoice per service, each with its `evidence_panel` filled in.

### 3. Platform status without a session

`GET /api/workspace` answers 401 without a token, but the header on the public page shows the
platform status to everyone. The frontend takes it from `GET /api/public/summary` instead, which
has no `synced_at`. Either make the status part public, or add `synced_at` to the public summary.

### 4. Who is signed in

`SessionOut` has `subject` and `organization_id` only. The header shows the subject
("officer") as the user's name. Expected:

```json
{ "role": "officer", "subject": "officer", "user": { "name": "Eleni Georgiou" },
  "organisation": { "id": "11496656Q", "name": "Nicosia Municipality", "name_el": "Δήμος Λευκωσίας" } }
```

Related: for an account of an organisation that is not the configured contractor, the workspace
names are the placeholders "Municipality" and "Contractor".

### 5. The bank on the advance offer

`FinancingOfferOut` does not say which bank makes the offer; the name appears only later as
`payments[].payee_name`. The frontend names the bank itself until then. Expected on the offer:

```json
"bank": { "id": "boc", "name": "Bank of Cyprus", "name_el": "Τράπεζα Κύπρου" }
```

### 6. Public totals that add up, and jobs

The month's measures overlap (`not_approved` includes `unverified`), so the frontend derives
"not confirmed by sensors" = `unverified` and "confirmed but not approved" = `not_approved` −
`unverified`. The billed amount of a payment is joined in from `/api/public/invoices`. Jobs are
not published, so "8 of 10 jobs confirmed" is left out. Expected in the summary:

```json
{ "paid": "680.00", "not_confirmed_unpaid": "170.00", "confirmed_not_approved": "0.00",
  "services": [{ "service_type": "lighting", "paid": "680.00", "jobs": 10, "jobs_confirmed": 8 }],
  "recent_payments": [{ "publication_id": "…", "paid_at": "…", "amount": "680.00",
    "billed_amount": "850.00", "jobs": 10, "jobs_confirmed": 8, "contractor": "…", "service_type": "lighting" }] }
```

### 7. Officer month totals as parts

`GET /api/officer/summary` returns overlapping measures (`confirmed` includes invoices not yet
decided). The inbox strip shows four parts that add up to the invoiced amount, so it is still
summed from the list in the browser. Expected:

```json
"parts": { "confirmed_decided": "0.00", "withheld_decided": "0.00", "rejected": "0.00", "undecided": "850.00" }
```

### 8. The repair deadline and the nights

`repair_cutoff` is midnight after the period's last day, which falls inside a night
(18:00–06:00). The frontend draws the deadline line between nights, so the line appears only
once a night starts after that day (in the demo: after 18:00). The verdict and the reason are
right at all times. A flag per night would settle it: `"after_repair": true`.

### 9. Smaller ones

- **Windows:** the backend does not start without the `tzdata` package
  (`ZoneInfoNotFoundError: 'Asia/Nicosia'`). It is not in `requirements.txt`. I installed it into
  the local virtual environment only.
- **Payments in lists:** list items have no payments, so the contractor's "Paid in the last
  30 days" uses the invoice's last change as the payment time. The card has the real payments.
- **Parties:** `contractor` is a string, with no id and no Greek name; `customer` is absent
  (taken from the workspace).
- **Events:** actors are roles ("officer", "jinius", "demo_bank"), not people; `payment_updated`
  carries no amount. The history takes payments from `payments[]` and shows the organisation.
- **Line descriptions** are not translated (stated in the contract). In Greek they stay English.
- **401 text:** a request without a token answers "Valid X-API-Key required", although browser
  sessions are bearer tokens. The text is only logged.
- **Paging:** the lists return at most 100 entries; the frontend reads the first page only.
- **Demo profile:** `integration/frontend/demo.env.example` has no password accounts
  (`password_sign_in: false`). See the decisions below.

## Decisions I took alone

1. **Separate worktree.** The main checkout was not in a state I could switch branches in
   without touching your files (see below), so the integration lives in
   `C:\Users\arsen\apodexy-integration`. The backend's own guide suggests a worktree too.
2. **Merge conflicts.** Four add/add conflicts, all resolved to the backend branch's version, as
   its guide prepared: `.gitignore`, `backend/integrations/smart_nicosia/client.py`,
   `scripts/smart_nicosia_smoke.py`, `tests/test_smart_nicosia_client.py`. After the merge,
   nothing outside `frontend/` differs from `origin/codex/backend-agent`.
3. **Password sign-in, not demo sign-in.** Pass 5 decided that demo mode never runs against the
   real backend, and the build refuses that combination. The backend's demo profile has no
   password accounts, so I made a local profile, `.env.integration` (git-ignored): the committed
   demo profile plus three test accounts with generated passwords and a separate database
   `data/integration.db`. If you want the one-click role switcher on the real backend for the
   stage, that rule has to be relaxed; I did not do it.
4. **Token in sessionStorage.** The contract prefers memory or a server-side session. Memory
   alone would sign the user out on every reload, so the token is kept per tab in
   sessionStorage. A script on the page could read it; the stricter home is an httpOnly cookie
   behind a server-side session.
5. **The backend's types are referenced, not copied.** `lib/api/backend/dto.ts` imports them,
   type-only, from `integration/frontend/schema.d.ts`. I did not add `openapi-fetch`: the
   existing transport already does what was needed.
6. **Statuses.** `partially_paid` with the approved amount settled is shown as "Paid": what
   stays unpaid was never approved. `voided`, `source_changed` and unknown states are "On hold",
   never "Rejected".
7. **Saying less instead of inventing:** no sensor count, no device grid, no jobs. The summary
   is marked "written from fixed rules, without AI" when the backend says the rules wrote it.
   The sentence under each line is the backend's own reason.
8. **Login field.** Its label is now "Email or username".
9. **`tzdata`** installed into the local virtual environment so the backend starts on Windows.
10. **The platform state** (`operational`, `degraded`, `unavailable`) is not shown: the chip says
    "connected" whenever the backend answers. In the demo the state is `degraded` (one of ten
    devices is silent by design).

11. **No upstream for the integration branch.** Creating it from `origin/codex/backend-agent`
    made git track that branch; I removed the tracking (`git branch --unset-upstream`), so a
    push from a git client cannot land on the teammate's branch by accident.

Decisions 3 to 8 and 10 are recorded in `DECISIONS.md` under "Backend integration".

## Processes

Stopped in Step 0, each by PID after checking its command line:

| PID | What |
|---|---|
| 14136, 10328, 16692, 4792, 27440, 13240, 15480 | The frontend dev server tree (`npm run dev --prefix frontend`, `next dev`, its server and two Turbopack workers) on port 3000, started by an earlier session. Stopped through the app's own preview control. |
| 15524, 22244 | Two copies of `watch_ivan.sh`, the script that waited for a push to `feature/ivan`. No longer needed. |

Left alone: your Chrome (PID 5600 and its children) and Edge (PID 11688 and its children, a
normal background Edge, not headless). No headless browser from earlier runs was left.

Started and stopped during this work: test browsers (all closed), a temporary mock dev server on
port 3001 (stopped), earlier instances of the backend and the frontend (replaced).

Left running for you:

- backend API: `.venv\Scripts\python -m uvicorn backend.main:create_app --factory --env-file .env.integration --host 127.0.0.1 --port 8002`
- backend worker: `.venv\Scripts\python -m backend.worker --env-file .env.integration` (the API needs it: it imports and checks invoices)
- frontend: `npx next start -p 3000` in `frontend/` (production build)

All three run from `C:\Users\arsen\apodexy-integration`.

## State of the main checkout

When this work started, `C:\Users\arsen\apodexy.cy` was not as the previous session left it:

- It is on branch `feature/ivan` (commit `f96931a`, "Create gay.txt"). The reflog shows a stash
  and a checkout from `feature/arseny` at 23:15:54; the stash is named
  `!!GitHub_Desktop<feature/arseny>` and holds `.claude/launch.json`.
- About 9,600 files are staged as new (`frontend/node_modules`, `frontend/.next`, Python caches),
  because that old branch has no `.gitignore` for them.
- A partial, untracked copy of `feature/arseny`'s files is in the working tree (65 files
  identical to the branch, 39 missing, `tsconfig.json` rewritten by the dev server).

It looks like branch switches in GitHub Desktop, one of them interrupted. Nothing is lost:
`feature/arseny` is complete at `80652b7` locally and on origin. I changed nothing there. To get
back to a clean `feature/arseny`, one safe way is: `git restore --staged .`, delete the untracked
copies under `frontend/`, `scripts/`, `tests/`, `backend/` that git lists, then
`git checkout feature/arseny`. Do it only after looking at `git status` yourself.

## Root-level files touched

- `.gitignore`: merge conflict, resolved to the backend's version. Its content is the backend's, unchanged.
- No other root-level file was edited. `backend/integrations/smart_nicosia/client.py`,
  `scripts/smart_nicosia_smoke.py` and `tests/test_smart_nicosia_client.py` also conflicted and
  kept the backend's versions.
- Local, git-ignored, not committed: `.env.integration`, `.venv/`, `data/`, `frontend/.env.local`.

## What could not be tested, and why

- **Real bank and real invoicing source.** BoC and Jinius are disabled in the synthetic profile;
  no credentials were used or looked for. The advance is the synthetic executor
  (`execution: synthetic_demo`); with a real profile the backend answers `can_accept: false`,
  and the frontend then shows no offer. That path is mapped but was not exercised.
- **AI summaries.** The language model is off in the profile, so every summary came from the
  rules. The "AI-written" note was not seen live.
- **Bins, cameras, info screens** on real data: no such invoices in the demo data (gap 2).
- **"Checking…" and "On hold" states:** the worker finishes within seconds and nothing in the
  demo is voided or changed at the source. These paths are type-checked only.
- **Sign-in lockout (429)** was not triggered on purpose: it would lock a test account for five
  minutes. Mapped by status code only.
- **Session expiry after 8 hours** was simulated by ending the session on the backend.
- **Lists longer than 100 entries**, and invoices that mix services.
- **Backend test suite.** I did not run `pytest` or `make check` (there is no `make` on this
  machine); the backend was exercised through its HTTP API only.
- **Phone layouts on real data** were not re-checked in this run; they were checked on mocks in pass 5.

Mock mode still works on this branch: the mock rules test passes 33/33 and the mock flow 70/70
in English and in Greek.

## After the report: two backend-side fixes for CI

Made on 29 November at the owner's explicit request, after the pull request's CI failed in the
backend's own checks. They are the only changes outside `frontend/` on this branch.

- `tests/test_evidence_contract.py`: one test pinned its capture time to 28 Nov 2026 while the
  demo source dates its invoice by the real clock, so it started failing when that day passed.
  The capture time now follows the real clock (frozen for the test) and the "late" period is
  set relative to it. No application code changed.
- `.github/workflows/backend.yml`: CI Python 3.12 → 3.13. `docs/openapi.json` was generated
  under 3.13, where status 422 is named "Unprocessable Content"; under 3.12 the app says
  "Unprocessable Entity" and the comparison test fails. This check was already failing on
  `codex/backend-agent`.

With both, the backend's `make check` steps pass locally on Python 3.13: ruff, 247 tests, the
OpenAPI export check and the smoke script. This replaces the "not run" note above for the
backend test suite. A remaining edge in the demo source itself: its "fresh" reading is five
minutes old, so in the first five minutes after midnight (Nicosia) it predates the repair cutoff.

## After the report: testing on real data (29 November)

With the backend agent's handoff (provider credentials and profiles, kept in git-ignored
local files), every feature area was run on real data and the findings fixed on branch
`feature/real-data`. Backend code changed here, at the owner's request.

What was run: real Smart Nicosia sensors for all four services (invoices on real street
lights, bins, cameras and info screens), a sync with the real Jinius integration API and its
one invoice, one AI summary through OpenAI, BoC sandbox account reads, and the synthetic
advance flow. No payment was sent to Jinius or BoC, no invoice was created in Jinius, and the
unresolved €85 Jinius payment was not touched.

What changed:

- **Sensor counts per service** (gap 1, closed). The backend saves a snapshot of the
  provider's catalogue (`backend/city.py`, `city_services` in the workspace and the public
  summary); the header and the public hero show it: 425 devices on the real platform.
- **No Pay button on an unresolved payment.** An invoice whose payment is in flight or
  unknown shows a warning instead (frontend `payment_pending`).
- **Platform status without a session** (gap 3): the public summary now carries what the
  header needs, including when the counts were read.
- **Organisation names** on a Jinius profile no longer fall back to "Municipality" and
  "Contractor": the workspace reads the buyer and seller the way invoices are normalised.
- **No synthetic invoice on real sensors:** the demo invoice source no longer seeds its
  invoice when the sensors are real.
- **No-rule notice** for cameras and info screens, above their real observations.
- **Phone:** the officer inbox no longer scrolls sideways (a pass 5 regression).

Still open: the advance exists only in the fully synthetic profile (the backend refuses a
synthetic advance next to real providers, and no real BoC advance API was supplied);
cameras and info screens have no agreed rule; gaps 4 to 8 above; lamp wattage is not passed
through; the backend is configured for one municipality and one contractor.

## First payment through Jinius from the app (29 November)

Three invoices now exist on the Jinius integration platform. APOD-TEST-002 and APOD-TEST-003
were created by the owner in the Jinius portal and were read, checked against real sensors,
approved and (003) paid from this app.

- **Fetching works.** A new portal invoice appears within one worker cycle (15 seconds). The
  line item code is the device ID; the invoice period is the checked night.
- **Checking is not automatic in the handed-over profiles** (`APODEIXI_AGENT_AUTO_ANALYZE` is
  false there, because a check can call OpenAI). With it off, a fetched invoice stays pending
  and the app has no button to start the check. The local profile used for the run has it on.
- **Paying works, and exposed two faults, both fixed.** Jinius took and completed the €170
  payment of APOD-TEST-003, but answered the request with something the backend does not
  recognise as a receipt, so the operation stayed "unknown"; and the officer's screen kept
  the confirm step open. The backend now settles such a payment from Jinius's own record of
  it (one unambiguous match, read only, never a resend), and the screen closes the confirm
  step once a payment has been sent. The invoice reads Paid, with the Jinius reference.
- **The €85 payment of APOD-TEST-001 is unchanged:** Jinius shows no payment for it, so it
  stays unconfirmed and locked.

Not verified: the shape of Jinius's answer to a payment request (it was not kept; the next
one will be saved), and the closed confirm step on screen for an unconfirmed outcome (covered
by typecheck and build only).
