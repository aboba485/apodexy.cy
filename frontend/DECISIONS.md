# Apodeixi frontend — decision log

Source of truth for frontend decisions. If any prompt or older instruction contradicts this file, this file wins. Record every accepted decision here when it is made. Never revert code towards an older prompt without checking this log.

Superseded prompts (do not re-apply): frontend.md, frontend-redesign.md.

## Principles
- A product, not a demo: clean, typed, reusable; no hacks, no dead code.
- Frontend only touches frontend/. API contract: AGENTS.md.
- Components never hard-code numbers, names or dates; everything comes from the data layer.
- Evidence views are chosen by service type in one place (EvidenceView).
- Apodeixi verifies all city services. Street lights are one of four (lights, bins, cameras, info screens), never the default framing: shared screens, copy and empty states speak about "work" and "sensors", not lamps.

## Visual system
- "Night proof" tokens: night #0F1B2D, ink #1A2333, lamp #F5B53F, paper #FFFFFF, limestone #EEF1F4, confirmed #1E7A5A, withheld #B5463C, silent #8B95A5. Public Sans, tabular figures, sentence case, no monospace.
- Night header with role switcher and the "Smart Nicosia connected" chip.
- Motion: night-panel light-up on the officer card, seal on Approve.
- Lamp colour: lit dots, advance amounts, "Advance available" badge.

## Dates
- Always day and month ("13 Nov"); ranges "13–19 Nov 2026". One shared formatter.

## Evidence views
- Street lights: full night panel on officer AND contractor screens; axis and deadline line as in 6edbad1. The compact strip in the contractor table (81b48a7) is rejected.
- Waste collection: as in the first build — mini fill-level chart per line in the lines table with "73% → 8%". No dark panel, no night grid.
- Cameras / info screens: uptime strip, one segment per day.

## Amounts and copy
- Headlines and buttons without cents; tables and payment order with cents.
- Closed invoices show a neutral result ("8 of 10 confirmed").

## Public page
- Contractor names shown; no per-line reasons; no red.
- Seeded so a fresh browser sees a full November.
- Hero covers all four services; counts from data.
- Empty month: one line; switcher only moves between months with data.
