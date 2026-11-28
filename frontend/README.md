# Apodeixi frontend

Next.js (App Router) + TypeScript + Tailwind CSS. Runs entirely on a built-in mock by default.

```
npm install
npm run dev        # http://localhost:3000
```

| Route | Screen |
|---|---|
| `/officer/invoices` | Officer inbox |
| `/officer/invoices/[id]` | Officer invoice card (approve, reject, pay) |
| `/contractor/invoices` | Contractor: my invoices |
| `/contractor/invoices/[id]` | Contractor invoice, "Get paid today" |
| `/public` | Public spending page |
| `/demo/reset` | Restore the initial demo state |

## Data layer

`lib/api` exposes one typed `api` object with two implementations:

- `mockApi` (default): deterministic seed data plus the decisions made during the demo, kept in
  `localStorage` so several tabs of the same browser share one state.
- `httpApi`: the real backend. Set `NEXT_PUBLIC_USE_MOCKS=false` and `NEXT_PUBLIC_API_BASE_URL`
  (see `.env.example`).

The contract in `lib/api/types.ts` is provisional: it was derived from `app-workflow.md`
because `AGENTS.md` was not in the repo yet. Align `types.ts` and `httpApi.ts` with the backend.

All figures are illustrative.
