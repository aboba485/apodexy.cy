# Apodeixi frontend — decision log

Source of truth for frontend decisions. If any prompt or older instruction contradicts this file, this file wins. Record every accepted decision here when it is made. Never revert code towards an older prompt without checking this log.

Superseded prompts (do not re-apply): frontend.md, frontend-redesign.md.

## Principles
- A product, not a demo: clean, typed, reusable; no hacks, no dead code.
- Frontend only touches frontend/. API contract: AGENTS.md and docs/frontend-contract.md at the repo root (contract 0.3.0).
- Components never hard-code numbers, names or dates; everything comes from the data layer.
- Evidence views are chosen by service type in one place (EvidenceView).
- Apodeixi verifies all city services. Street lights are one of four (lights, bins, cameras, info screens), never the default framing: shared screens, copy and empty states speak about "work" and "sensors", not lamps.

## Visual system
- "Night proof" tokens: night #0F1B2D, ink #1A2333, lamp #F5B53F, paper #FFFFFF, limestone #EEF1F4, confirmed #1E7A5A, withheld #B5463C, muted #5F6979 (secondary text), silent #8B95A5 (glyphs only). Tabular figures, sentence case, no monospace.
- Font: IBM Plex Sans, subsets latin + greek, weights 400 / 600 / 700. Public Sans has no Greek glyphs, so Greek fell back to a system font; IBM Plex Sans was the first of the candidates (IBM Plex Sans, Commissioner, Noto Sans) that builds with both subsets. Its heaviest weight is 700, so extra-bold headlines render at 700.
- Night header with the "Smart Nicosia connected" chip. The role switcher is a demo control (see Sign-in and demo mode).
- Header chip: "Smart Nicosia connected · 425 sensors in use · synced 2 min ago". The count is the sum of city_status over the four services, the same number as the public hero; the sync time comes from synced_at. No literals in the header component.
- Workspace names in the header come from the session: the signed-in user's organisation and the screen's role ("Nicosia Municipality · Officer"). getWorkspace now carries only the platform status (city_status, synced_at). The contractor screens list the invoices of the signed-in contractor.
- Motion: night-panel light-up on the officer card, seal on Approve.
- Lamp colour: lit street-light glyphs, advance amounts, "Advance available" badge.
- Device glyphs (components/DeviceGlyph.tsx): shape = service, fill = status. Circle = street light (lamp, the only glyph that glows), rounded square = bin (`waste` #5CC29A), diamond = camera (`signal` #8FC4F2), 16:10 rectangle = info screen (`signal`). Filled = working, confirmed, online; outline at 60 % = not working, not confirmed, offline; dashed silent grey = no data.
- The glyph is used for every device drawn as a dot: the public hero, the inbox "Lines" column, and the night panel (lamp glyphs). Inbox lines are drawn on paper with the verdict colours and no dark pill. The public hero has a legend under the grids.
- Exception, street-light night panel only: a dark night is a paper ring at 60 % (as before 579c83f), not an amber outline. The "lamp is dark" row is the key demo moment and must read instantly as "off"; an amber outline reads as "dim". The amber-outline rule stays for DeviceGlyph everywhere else (public hero, inbox lines).
- Not glyphs: verdict icons in the uptime rows (they judge the device, they are not the device) and the pickup markers on bin charts (events, not devices).

## Languages
- English and Greek with next-intl (4.16.2). The language is in the URL: /en/..., /el/... Routes keep their shape under the prefix.
- proxy.ts sends an unprefixed path (/, /public, /officer/invoices) to the language in the NEXT_LOCALE cookie, else English. The browser's Accept-Language is deliberately not used.
- The request locale comes from next/root-params (the path next-intl recommends with Cache Components); every language is prerendered through generateStaticParams. `<html lang>` follows the locale.
- Every UI string lives in messages/<locale>.json, grouped by screen or component. English is the reference: i18n/request.ts types the Greek file against it, so a missing Greek key fails the build; global.d.ts makes every t() key type-checked.
- Rich-text tags in messages are named by their style (green, muted, strong, lamp), never after an argument, because tags and arguments share one namespace.
- Plurals use ICU messages ("{count, plural, one {# invoice} other {# invoices}}").
- Formatting is locale-aware: lib/format.ts builds one formatter per language (formatFor), components use useFormat(). English dates follow en-GB ("13 Nov"), amounts en-IE ("€680.00"); Greek uses el-GR ("13 Νοε", "680,00 €"). "synced 2 min ago" uses Intl.RelativeTimeFormat.
- Evidence wording lives in lib/useEvidenceText.ts; lib/evidence.ts keeps only facts (sorting, cutoffs, watts, offline).
- Language switcher "EN | ΕΛ" at the right of the header. It keeps the page and its query and stores the choice in the NEXT_LOCALE cookie for a year. The path is read when the user clicks, not during render, so dynamic pages still prerender.
- Data stays as the API sends it, in its own language: contractor, device, officer and bank-account names, line descriptions, agent summaries, officer notes, rejection reasons and API error messages.
- Exception: when a payment goes to the bank, the bank is named from messages ("Bank of Cyprus" / glossary), not from the payee_name field.
- Invoice history builds each entry from its fields (amount, actor, payee). System notes sent with events are not shown; notes written by people (approval note, rejection reason) are.
- Raw tooltips (verdict = ..., status = ..., sensor values) are API field names and stay untranslated.
- Header spacing is tighter (12 px gaps, narrower switcher padding) so the English header still fits at 1280 px with the language switcher.
- Greek: messages/el.json, marked "_review": machine-assisted translation. **Native review by a Greek speaker is pending.**
- Greek glossary: Δήμος Λευκωσίας, Λειτουργός Δήμου, Ανάδοχος, Τιμολόγιο, Επιβεβαιώθηκε / Δεν επιβεβαιώθηκε / Χωρίς δεδομένα, Οδικός φωτισμός / Κάδοι απορριμμάτων / Κάμερες / Οθόνες πληροφόρησης, Έγκριση / Απόρριψη / Πληρωμή, Πληρωθείτε σήμερα, Τράπεζα Κύπρου, Δημόσιες δαπάνες. Apodeixi stays in Latin. "Public" in the role switcher is Κοινό.
- Greek sentences place inserted names where they stay in the nominative or accusative (Τράπεζα Κύπρου, Δήμος Λευκωσίας), never in the genitive, which a single string cannot inflect.
- A month name stands next to its year in Greek ("Νοέμβριος 2026"); alone Intl gives the genitive "Νοεμβρίου", so formatMonthName takes the month from the month-and-year format.
- Organisation names can come in other languages from the API: Party.names keyed by language ("el": "Δήμος Λευκωσίας"); usePartyName picks it, else name. Contractor names are registered in Latin and have none.
- The amount field shows the reader's convention ("680.00" / "680,00") and parseAmount reads either, with or without thousands separators.
- Header layout for longer languages: the status chip may wrap onto two balanced lines and absorbs the squeeze (shrink 10 against the workspace's 1); from 1280 px the workspace never shrinks. Wording is never shortened.
- Officer card columns are 66 / 34 (were 68 / 32) so the Greek payment order stays above the fold at 1280 × 720 with the payee on one line.
- Phones: card grids cap their column at the screen width (evidence panels scroll inside themselves); a service name is never narrower than its longest word; inbox line glyphs never wrap; a hero heading keeps its count after the last word.
- Open: agent summaries, line descriptions and the mock API's error messages arrive in English. The backend should return them in the requested language.

## Sign-in and demo mode
- Feature flag NEXT_PUBLIC_DEMO_MODE (lib/config.ts; defaults under "Build flags"). On: the role switcher in the header, the demo-account shortcuts on the login page, the "Reset demo" link and the "Demo build. All figures are illustrative." line. Off: none of them; the header shows the signed-in user and Sign out (or Sign in on open pages), and /demo/reset is not found.
- Auth is part of the data layer (Api.getSession, signIn, signOut, signInAsDemo). signIn returns null for a wrong email or password and throws for anything else. httpApi has the same methods on provisional paths (/api/auth/session, /api/auth/sign-in, /api/auth/sign-out) until the AGENTS.md contract names them; it sends cookies (credentials: include). The two demo helpers (signInAsDemo, resetDemo) exist only on the mock: httpApi answers them with "not found", because demo mode is never built against the real backend.
- Mock accounts live in lib/api/mock/seed.ts: one officer of Nicosia Municipality (Eleni Georgiou) and one person at the demo lighting contractor (Andreas Christou). Their emails end in .test and their passwords are mock test values, not real credentials. No tokens or secrets are in the repo.
- The mock keeps the signed-in account per browser tab (sessionStorage), so an officer tab and a contractor tab of one browser stay two people, as on two devices. Invoice state stays shared across tabs (localStorage).
- SessionProvider (lib/session.tsx) holds the session for the whole app; RequireSession guards the officer and contractor workspaces inside AppShell. Without a session the user goes to /login?next=<page> and returns there after signing in. A signed-in user of the other role stays on the page and reads "You are signed in as <name> (<role>). This page is for <role>.", with a link to their own workspace and Sign out; nobody with a valid session is bounced to the login page. A next path into the other role's area falls back to the role's home. next must start with exactly one "/" and contain no backslash or control character; anything else ("//host", "/\\host", a full URL) is ignored. Right after Sign out the guard opens a plain /login.
- In demo mode the role switcher, the landing page cards and the reset page links sign in as the matching demo account before opening the workspace (RoleLink): one click, as before. Public stays open without a session, and so does /login.
- The guarded layouts and pages set `instant = false` (Cache Components): they wait for the session check by design, so Next does not flag them in dev. The two list pages are therefore thin server pages around client views (InvoiceInbox, ContractorInvoiceList), like the invoice pages. The client guard only hides UI; protecting data is the API's job.
- Login page /[locale]/login on the night colour: wordmark, a row of five lit lamps, title, one sentence, email and password, Sign in (busy and error states, "Email or password is incorrect"), language switcher, and in demo mode two quiet demo-account links. No sign-up and no password reset.

## Accessibility
- Text colours: `ink` for content, `muted` (#5F6979, 5.6:1 on paper) for every secondary text: table headers, hints, timestamps, labels, footer, closed rows. `silent` (#8B95A5) is too light for text and is used only for glyphs, strokes and icons (no-data glyphs, the fill line, a closed row's service icon, a disabled arrow).
- One focus ring for every control, set once in globals.css: a solid 2 px night ring between two paper rings, so it reads on paper, limestone and night alike. Inputs carry no focus style of their own. Headings that only take focus from code (tabindex -1) show no ring.
- Evidence panels are drawings: the drawn grid is hidden from screen readers and each panel carries the same evidence as a visually hidden table (EvidenceTable: one row per device, one column per date, the verdict and the note in words). Chosen over focusable cells: a panel can hold 140 cells, which would be 140 tab stops. Sighted users get the per-night detail on hover and on tap; nothing on the page needs the tooltip to be understood (the dots, the axis and the row notes say it). No ARIA row roles outside real tables.
- Offline days in an uptime strip are hatched (`.hatch`): different from online by pattern, not by colour alone.
- Words meant only for screen readers are visually hidden text, never aria-label on a plain span. aria-label stays on elements with a role (img, nav, button).
- The amount field names its hints with aria-describedby (the amount confirmed by sensors, and the error when the value is unreadable).
- After Approve, Reject or Pay, focus moves to the heading of the payment order that states the new state, so a keyboard or screen-reader user is told what happened.
- The euro sign in the amount field sits where the language writes it: before the number in English, after it in Greek ("680,00 €"). Format.euroAfter decides.

## Navigation
- Every page has its own title in the language of the address, followed by the brand ("Invoices · Apodeixi", "Τιμολόγια · Apodeixi"): messages meta.pages, set through i18n/pageTitle.ts. Invoice pages are titled generically ("Invoice"): the invoice number is known only after the API answers.
- Unknown addresses show a branded, localized not-found page on the night colour (app/[locale]/not-found.tsx) with HTTP 404; a catch-all page under each language routes every unmatched path to it. Known limit: for an unmatched path the server answers 404 with an empty shell and the browser draws the page, so without JavaScript it is blank (the status and noindex are still correct).
- Demo mode on a phone: the role switcher is one button that opens the same three roles (a row of three from 768 px up). Without demo mode the header shows the user and Sign out as before.
- A demo sign-in that fails (RoleLink) says why in a floating alert and stays on the page.

## Build flags
- Two build-time flags, both fail closed (lib/config.ts): NEXT_PUBLIC_USE_MOCKS and NEXT_PUBLIC_DEMO_MODE accept exactly "true" or "false". Unset: mocks are on in development and off in production; demo mode is on only in development on mocks. A production build with no environment variables ships no mock data and no demo controls.
- Demo mode needs mocks. NEXT_PUBLIC_DEMO_MODE=true with NEXT_PUBLIC_USE_MOCKS=false stops the build and `next dev` with an error (next.config.ts): demo mode signs in without a password and must never face the real backend. Decided here: with mocks off and the flag unset, demo mode is simply off, so pointing a development server at the real backend needs one variable, not two.
- next.config.ts resolves the defaults once and compiles both values in as constants (its `env`), so the app always sees "true" or "false". The API facade loads the mock with a dynamic import behind that constant: a build without mocks contains no mock chunk, seed data or demo accounts (checked by searching the build output).
- Both flags are documented in .env.example and README.md. The demo build for the stage is `NEXT_PUBLIC_USE_MOCKS=true NEXT_PUBLIC_DEMO_MODE=true npm run build`.
- With the backend unreachable the header shows "Smart Nicosia not reachable" and neither Sign in nor a user: the session is unknown, not absent.

## Dates
- Always day and month ("13 Nov"); ranges "13–19 Nov 2026". One shared formatter.
- All date and amount formatting lives in lib/format.ts (useFormat in components); components never format dates themselves.
- Night-panel axis: every column stacks the day over its month ("16" over "Nov"), so 12 or more columns fit at 1280 px and a window crossing months labels itself.
- Night-panel header: "Nights 16–27 Nov 2026", with the key on the same line.
- Date with time: "21 Nov, 03:00".

## Evidence views
- Street lights: full night panel on officer AND contractor screens; axis and deadline line as in 6edbad1. The compact strip in the contractor table (81b48a7) is rejected.
- Waste collection: as in the first build — mini fill-level chart per line in the lines table with "73% → 8%". No dark panel, no night grid.
- Cameras / info screens: uptime strip, one segment per day.
- The mapping lives in components/evidence/EvidenceView.tsx. A service has either a dark panel above the lines table (lights, cameras, info screens) or a small chart inside each table row (bins). Screens render EvidenceView and LinesTable and never check the service.
- Uptime strip: online = confirmed green, offline = silent grey with a hatch, no data = dashed outline. Dates at both ends of the axis, each day in the tooltip ("9 Nov · Offline"), row note "11 of 14 days online" (cameras) or "9 of 15 days healthy" (info screens). No entrance animation.
- Bin chart: the "73% → 8%" label sits to the upper right of the collection point, where the level is always low, so it never crosses the line. Text stays at 13 px.
- Data shape: Evidence carries nights (lights), days (cameras, info screens) and readings + pickups (bins); the unused ones are empty.
- The view is chosen by the invoice's service_type (EvidenceView), not by what its lines contain, so an invoice with no lines still resolves: its panel is absent and the lines table says "This invoice has no lines."
- The work named in an invoice header is the service name from the messages ("Street lights"), not the description of the first line.
- A street light with no night after the repair deadline yet reads "No nights after the repair yet.", never "every night".
- Uptime panels on a phone stack each row: device name, the strip at full width, then the note under it.

## Data layer
- Ownership: contractor screens call getMyInvoices() and getMyInvoice(id). The session decides whose invoices these are; the client never sends a contractor id. Another contractor's invoice is "not found" (404), also in the mock. Officer calls need an officer session (401 without one, 403 with the wrong role).
- Before the officer decides, a contractor's invoice comes without the sensor result, in the data itself and not only in the UI: MyInvoice has result "withheld" (no verdicts, evidence, confirmed amount, verdict counts, summary or verification event) or "published".
- Errors: every failure is an ApiError { status, code, messageKey } (lib/api/errors.ts). Codes: bad_request 400, unauthenticated 401, forbidden 403, not_found 404, conflict 409, invalid 422, server 5xx, network (no response), unknown. The UI shows messages errors.<code> through useErrorText; raw details are logged once by the api facade (lib/api/index.ts) and never shown. Invoice pages show "Invoice not found." for 403 and 404.
- A 401 on any call that needs a session ends the session: the facade announces it, SessionProvider clears the session, and the guard opens /login?next=<page>&reason=expired with "Your session has ended. Sign in again." A 401 from getSession, signIn or signOut is an answer, not an ended session.
- An unreachable backend is never a sign-out. Polled screens keep their data and show "Server not reachable. Retrying…"; on a first load the session check keeps retrying every 5 s (status "unreachable") and the guard shows the same notice instead of redirecting.
- One polling hook (lib/usePolling.ts): requests carry a sequence number and only the newest may write, so stale answers are dropped; a mutation result set with setData outranks polls in flight; a hidden tab loads once but does not poll, and refetches at once when shown.
- httpApi: headers are merged (defaults, Accept-Language of the page, the bearer token, then the caller's); Content-Type only with a body; no cookies are sent; statuses map to ApiError codes; the backend's own error text ({ error: { code, message } }) goes to the log only.
- The mock validates what it reads from localStorage: a wrong shape or unknown invoice ids reset it to the seed with a console warning.
- Events in the history have ids; lists are keyed by them.

## Money
- Inside the frontend every amount is integer cents: the branded type Cents in lib/money.ts with add, sub, min, pct and share. No float arithmetic or float comparison on money anywhere. lib/format.ts divides by 100 once, for display.
- The boundary is the data layer: the mock seed is written in cents; the backend sends decimal strings ("680.00") and lib/api/wire.ts is the one place that converts them, digit by digit, in both directions.
- parseAmount reads typed amounts digit by digit into Cents (never through a float) and returns null when unreadable.
- Advance model (decided 28 Nov): invoice factoring with a reserve. Financed = min(approved, verified). Advance 95 %, fee 1 % of financed, paid today = advance - fee. When the municipality pays the bank, the bank keeps its advance and releases the remainder (payment - advance) to the contractor. Demo invoice: financed 680.00, advance 646.00, fee 6.80, today 639.20, remainder 34.00, contractor total 673.20.
- FinancingOffer carries reserve_amount, remainder_amount, remainder_paid_at and remainder_reference; status repaid means the remainder was released. The history has a remainder_paid event. The mock releases the remainder at the moment the officer pays.
- Contractor list: "Awaiting payment" counts approved invoices in full and the remainder of financed ones; "Paid in the last 30 days" counts payments, advances and remainders.
- Money actions are confirmed in a second, inline step (ConfirmStep): Pay shows the amount, the payee and, with an advance, what the bank keeps and passes on; "Get paid today" shows today's amount, the fee, the remainder, the total and who pays. Both say "This cannot be undone." and disable while submitting. Focus moves to the step's title. Approve and Reject move no money and keep their existing flow.
- Idempotency: Approve, Reject, Pay and Accept advance take an idempotency key. useAttemptKey gives one key per attempt: retrying the same request reuses the key, a changed request gets a new one. httpApi sends it as the Idempotency-Key header; the mock returns the first result for a repeated key.
- The mock's stored state moved to apodeixi-mock-state-v2 (cents, idempotency keys); older stored state is ignored.

## Amounts and copy
- The financing bank is data: every advance offer carries its bank as a party (FinancingOffer.bank, with a name per language), and every text that names the bank takes it from there. No message hard-codes the name or an abbreviation, except the landing-page sentence about the product.
- Headlines and buttons without cents; tables and payment order with cents.
- Closed invoices show a neutral result ("8 of 10 confirmed").

## Public page
- Contractor names shown; no per-line reasons; no red.
- Seeded so a fresh browser sees a full November.
- Hero covers all four services; counts from data.
- Counts come from city_status in the public summary: one entry per service with total, active, faulty and silent. The headline number is their sum. Column widths follow the device counts so the dots are equally dense.
- The hero and its h1 sit inside main.
- Under the explanation the hero says where the figures come from and how fresh they are: "Live data from the Smart Nicosia platform · updated 8 min ago". The time is when the device counts were last read from the platform (city_checked_at in the public summary; on the backend, the newest checked_at of city_services, refreshed every 15 minutes by default). "Live", not "real time": the counts are a periodic reading and the street lights are judged on last night. Without counts or without a time the line is left out.
- Empty month: one line; switcher only moves between months with data.
- No map on the public page (29 Nov, the team's call; it was there for a few hours). The map of the sensors is a workspace tool: see "Map of the sensors". The public page keeps the counts and the glyph grids, and the device list is no longer public.
- The month is part of the address: /public?month=2026-11. The arrows are links, so a month can be shared, reloaded and reached with the back button. No month in the address means the current month; an unreadable one is ignored.
- The page does not depend on the API to say what it is: the h1, the explanation and "How it works" are in the first HTML (the static shell). While the figures load the headline has no count; when the server does not answer the page says "Figures are temporarily unavailable" and keeps asking.
- Next step, not done in this pass: render /public on the server with revalidation, so the figures themselves are in the first HTML for search engines and slow phones. Today the figures arrive with the first answer from the API in the browser.
- Money that was not paid is split by reason: not_confirmed_amount (the sensors did not confirm the work) and not_approved_amount (the sensors confirmed it, the officer still did not approve it). The page says the two in separate sentences; the second appears only when it is above zero. invoiced = paid + not confirmed + not approved.

## Map of the sensors
- Where (29 Nov, the team's call): on the officer's inbox and on the contractor's invoice list, one shared component (components/CityMap.tsx) with a `view`. Not on the public page.
- Officer (`view="city"`): every device of the platform. Contractor (`view="own"`): only the devices their own invoices name that are not working, which here means faulty or silent: both are devices the sensors do not confirm, and the two stay apart on the map (outline vs dashed) and in the chips. The backend decides what a session gets (GET /api/city/devices, by role); the component only picks the words. A contractor with nothing out of order reads one line saying so instead of an empty map.
- Closed when the screen opens: a button ("Show the sensors on a map" / "Show my devices that are not working") opens it and "Hide the map" closes it. Until then nothing of the map is loaded: not Leaflet, not the devices, not the street tiles. The opened map sits in a night panel, so the glyph colours and the dark street map read as on the public hero.
- Marks: one per device in the glyph language: colour = service, filled = working, outline = not working, dashed = no data. Marks that are not working are drawn on top. Chips filter by service and by state, and only the services and states present on that map get a chip. A mark's label names the device, its service and its state. The devices are asked once a minute (they change with the backend's snapshot). A device without a position is counted under the map, never placed by guess. One or two devices are shown with their streets around them (the first view never zooms closer than level 16).
- The user's own position (29 Nov, the team's call, after one removal): a white dot with a halo, a mark no device uses, with a faint circle for how far off the position may be. No label on it: "You are here" was removed on purpose, and the dot has no tooltip and cannot be pressed. The browser asks the user when the map is opened and the position is followed while it stays open; it is drawn in the browser and never sent anywhere. A user within 3 km of the devices is brought into the first view; one further away keeps the view of the devices. The button in the map's corner moves the map to the user; if the browser gives no position, one line under the map says so, and only after the button was pressed. Needs a secure address (https or localhost): browsers give no position otherwise.
- Technology: Leaflet 1.9 (the one added dependency), loaded in the browser only when the map is opened, drawing on a canvas. The street map is OpenStreetMap's standard tiles, turned grey and dark with a CSS filter so only the marks carry colour; the attribution stays visible. Known cost: the user's browser asks tile.openstreetmap.org for the tiles, and that server's usage policy suits light traffic only. For production traffic, move to a tile provider with an agreement or self-hosted tiles: a one-line change (TILES in CityMap.tsx).
- Zooming: a touchpad pinch over the map zooms the map around the pointer, smoothly, and does not zoom the whole page (the browser sends a pinch as a wheel event with the Ctrl flag; CityMap.tsx answers it itself, which is also why the map has no zoom snapping). Ctrl + mouse wheel does the same. A plain two-finger scroll or wheel still scrolls the page past the map, so the map never traps the page. Buttons, a double click and a pinch on a touch screen zoom too. Not covered: Safari on a Mac reports a touchpad pinch differently and still zooms the page.
- Mock: the officer gets a device for every count of CITY_STATUS; the contractor gets the lamps of their seed invoices that the mock shows as dark or silent (seed.ts renames four generated lamps to the invoiced names so the two agree).

## Officer inbox
- A service icon starts each row. Contractor names truncate with an ellipsis below 1600 px; the full name is in the tooltip.
- Invoices are ordered by decision state, then newest first, so the four services interleave.
- "This month" strip: the invoiced amount in four parts that add up to it. Decided invoices split into confirmed and withheld (only the part the sensors did not confirm is called "withheld"); rejected invoices and invoices awaiting a decision are shown in full as their own parts, and only when above zero. Nothing invoiced: one line and no bar. The totals are summed from the inbox list for now (marked TODO in InvoiceInbox.tsx): they belong to the API.
- A financed invoice has one status badge, "Advance paid by <bank>", not two.

## Mock data
- Cameras and info screens: an illustrative example SLA, not a real contract term: offline on at most one day of the period still counts as confirmed.
- The demo contractor is the lighting one, so bin and camera cards exist on the officer side only.
- Cameras: Nicosia Security Systems Ltd, contract NIC-CCTV-2026-002, €45 per camera per two-week period. CAM-2026-0011 (18–31 Oct) is paid; CAM-2026-0012 (1–14 Nov) awaits a decision with Stasikratous cam18 offline on 3 days.

## Backend integration (contract 0.3.0, branch integration/frontend-backend)
Decided on 28–29 November 2026 while integrating with the backend from codex/backend-agent. Details, the gap list for the backend and what was tested: INTEGRATION_REPORT.md.
- Two models, one adapter. lib/api/types.ts is the frontend's own model and stays the screens' language. The backend's responses are mapped onto it in lib/api/backend/adapt.ts (pure functions). httpApi.ts is transport only. The backend's wire types are not copied: lib/api/backend/dto.ts takes them, type-only, from the generated integration/frontend/schema.d.ts, so they cannot drift.
- Sessions are bearer tokens. The token is kept in sessionStorage: it survives a reload, belongs to one tab (an officer tab and a contractor tab stay two people, as on the mock) and ends with the tab. The backend's contract prefers memory or a server-side session; memory alone would sign the user out on every reload. Known cost: a script on the page could read it. The stricter home is an httpOnly cookie behind a server-side session.
- Sign-in is by username on the backend. The login form's one field takes "Email or username" and is sent as the username. Five wrong attempts lock sign-in for five minutes: the form says "Too many attempts" (ApiError code rate_limited, 429).
- Demo mode stays on mocks only (see Build flags), although the backend offers /api/demo/sign-in and /api/demo/reset in its development profile: httpApi answers both helpers with "not found". Against the backend the app is entered with a password. Relaxing this is a product decision, not taken here.
- Every decision (approve, reject, pay, accept the advance) is sent with the invoice version last read and an Idempotency-Key, answers with an operation, and then the invoice is read again: that reading is the result. A failed operation is an error; one still in flight is not repeated.
- Statuses. The backend's ten invoice states map onto the frontend's: received and awaiting_verification are "received"; fully_verified and needs_review are "verified"; approved is "approved", or "financed" once the contractor took the advance; paid, and partially_paid with the approved amount settled, are "paid" (what stays unpaid was never approved); voided, source_changed and anything unknown are "blocked" ("On hold"), never "rejected".
- An invoice whose sensor check has not finished has verification "pending": the inbox shows the invoiced amount and "Checking…", the card shows a notice and the lines without verdicts, and there is no payment order to decide on. Never "confirmed €0".
- Evidence. The backend's evidence_panel per line becomes the frontend's Evidence: nights {night, state, watts}, days, fill series, pickups, the repair cutoff. The sentence under each line is the backend's own localized reason (InvoiceLine.reason); the frontend words the evidence itself only on the mock.
- The summary says who wrote it: summary_source "ai" shows "AI-written summary…", "rules" shows "Summary written from fixed rules on sensor data, without AI."
- History shows the steps a person cares about (received, checked, approved or rejected, advance paid, paid, remainder paid). The backend's internal steps are left out; a completed payment is taken from the payments. The backend names roles, not people, so the organisation stands in as the actor.
- Sensor counts come from the backend's `city_services`: a saved snapshot of the sensor provider's whole catalogue, per service (added to the backend on 29 Nov; on the real platform 240 lights, 139 bins, 31 cameras, 15 info screens). The header chip and the public hero show them. Until the backend's worker has taken its first snapshot the list is empty: the chip then reads "Smart Nicosia connected · synced …" and the hero shows its heading without a count or a grid. A service with no devices is left out.
- Where the backend has no data the screens say less and invent nothing: no jobs per service or payment on the public page (those lines are left out).
- Public totals. The backend's month measures overlap; the page needs three that add up: paid, not confirmed by sensors (= its "unverified"), and confirmed but not approved (= its "not_approved" minus "unverified", never below zero). The amount each payment was billed for is joined in from /api/public/invoices.
- The header of a visitor without a session takes the platform status from the public summary, because /api/workspace needs a session.
- The officer's "This month" strip is still summed from the inbox list: the backend's /api/officer/summary returns overlapping measures (confirmed includes undecided invoices), not the four parts the strip shows.
- The financing bank is named in the adapter ("Bank of Cyprus", with its Greek name) because an advance offer does not say which bank makes it.
- Lists read the first 100 entries, the backend's page limit. Paging is not built.
- A payment in flight (sent, outcome not confirmed: the backend's sending, submitted, pending or unknown, or an amount still reserved by an open operation) sets InvoiceCore.payment_pending. The officer's order then shows a warning and no Pay button, the badge reads "Payment unconfirmed", and the contractor is told a payment was sent and awaits confirmation. Found on the real Jinius invoice, whose payment answered with an error: offering Pay again there could pay twice. The confirm step closes as soon as the payment request returns, whatever its outcome, so "Confirm payment" is never offered for a payment that was already sent. The backend settles such a payment by itself once Jinius shows it (see AGENTS.md), and the card then reads Paid.
- A service with no verification rule (cameras and info screens today: the backend's rule_supported is false) says so above its observations, through EvidenceView: "No verification rule is agreed for <service> yet." The observations stay visible as information. No rule or SLA is invented.
- Real-data profiles: with real sensors the backend no longer seeds its synthetic demo invoice, whose devices do not exist; invoices are created on real device IDs.
