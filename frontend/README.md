# Apodeixi frontend

Next.js (App Router) + TypeScript + Tailwind CSS, English and Greek (`next-intl`).
Design and product decisions are recorded in [DECISIONS.md](DECISIONS.md): read it before changing anything.

```
npm install
npm run dev        # http://localhost:3000, on the built-in mock, demo controls on
```

Every route lives under a language: `/en/...` or `/el/...`.

| Route | Screen |
|---|---|
| `/login` | Sign in |
| `/officer/invoices` | Officer inbox |
| `/officer/invoices/[id]` | Officer invoice card (approve, reject, pay) |
| `/contractor/invoices` | Contractor: my invoices |
| `/contractor/invoices/[id]` | Contractor invoice, "Get paid today" |
| `/public` | Public spending page |
| `/demo/reset` | Restore the initial demo state (demo mode only) |

## Configuration

Two build-time flags, set in `.env.local` (see [.env.example](.env.example)). They are compiled
into the app, so changing one means a rebuild. Both fail closed: a production build with no
environment variables ships no mock data and no demo controls.

| Variable | `true` | `false` | Unset |
|---|---|---|---|
| `NEXT_PUBLIC_USE_MOCKS` | The built-in mock is the backend | The real backend at `NEXT_PUBLIC_API_BASE_URL` | `true` in development, `false` in production |
| `NEXT_PUBLIC_DEMO_MODE` | Role switcher, demo-account shortcuts, "Reset demo", "Demo build" footer | None of them; `/demo/reset` is not found | `true` in development on mocks, `false` otherwise |

`NEXT_PUBLIC_DEMO_MODE=true` with `NEXT_PUBLIC_USE_MOCKS=false` is refused: demo mode signs in
without a password, so the build (and `next dev`) stops with an error.

| Build | Command |
|---|---|
| Demo on mocks | `NEXT_PUBLIC_USE_MOCKS=true NEXT_PUBLIC_DEMO_MODE=true npm run build` |
| Mocks with real sign-in | `NEXT_PUBLIC_USE_MOCKS=true npm run build` |
| Real backend | `NEXT_PUBLIC_API_BASE_URL=https://api.example npm run build` |

## Running against the backend

The backend lives at the root of this repository (FastAPI; see `../docs/frontend-integration.md`).
Start its API and worker, then:

```
# frontend/.env.local
NEXT_PUBLIC_USE_MOCKS=false
NEXT_PUBLIC_DEMO_MODE=false
NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8002

npm run build && npx next start -p 3000
```

The backend allows this app only on ports 3000 and 5173 (CORS). Sign-in needs password
accounts configured on the backend (`APODEIXI_AUTH_USERS_JSON`); the role switcher and the
other demo controls exist only on mocks. What works and what the backend still lacks is in
[INTEGRATION_REPORT.md](INTEGRATION_REPORT.md).

## Data layer

`lib/api` exposes one typed `api` object with two implementations:

- `mockApi`: deterministic seed data plus the decisions made in the browser, kept in
  `localStorage` so several tabs share one state. Loaded only in builds that use it.
- `httpApi`: the real backend. It is transport only (paths, headers, the bearer token,
  errors); `lib/api/backend/adapt.ts` maps the backend's responses onto the frontend's own
  types in `lib/api/types.ts`, and `lib/api/backend/dto.ts` names the backend's wire types,
  which are generated from its OpenAPI document.

Amounts are integer cents everywhere inside the frontend (`lib/money.ts`); the backend sends
decimal strings and `lib/api/wire.ts` is the one place that converts. Every failure is an
`ApiError` with a code the UI translates. Components never see a backend response.
