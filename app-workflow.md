# Apodeixi — application workflow (for the backend developer)

Status: updated 28 Nov 2026. The canonical implemented API contract is [AGENTS.md](AGENTS.md).
Factoring terms below were settled on 28 Nov; other sensor SLA examples remain illustrative.
Related docs: `claude/jinius-handoff.md` (Jinius details), `prompts/smart-nicosia-client.md` (sensor API client), `specs/ui-screens.md` (screens).

## 1. What the app does
- **The municipality pays a contractor only for work confirmed by Smart Nicosia city sensors.**
- The contractor invoices in Jinius → our agent checks every line against sensor data → an officer approves the verified amount in one click → payment goes out → the spending is published.
- **Bank feature:** after approval, the contractor can take an early advance from BoC on the verified amount ("Get paid today").

## 2. Actors and systems
| Who / what | Role | Where they act |
|---|---|---|
| **Contractor** | issues invoices, sees results, takes the advance | Jinius + our contractor screens |
| **Officer** (municipality) | approves / rejects / pays | our officer screens only (never Jinius) |
| **Public** | sees spending | our public page, no login |
| **Jinius** | e-invoicing: invoice in, approve / reject, payment status | API, polled (no webhooks) |
| **Smart Nicosia (Nokia IOC)** | sensor evidence, read-only | open API, no login |
| **BoC** | payments, advance disbursement | sandbox API |
| **LLM** | maps lines to devices when unclear, writes the officer summary | **never decides a verdict** |

## 3. End-to-end flow (happy path)
Numbers match the communication diagram.

**Backend scope, updated 28 Nov 2026:** automatic import → durable analysis queue
→ sensor evidence/rules → human approve/reject → contractor polling → immutable
public spending after confirmed payment is implemented. Direct BoC PSD2 sandbox
is implemented separately; B2B mass payments remain outside the supplied contract.
Run API and worker with
the same settings/database; automatic scheduling is enabled by default and can
be explicitly disabled. FinancingOffer, reserve arithmetic and repayment routing
are implemented with an **isolated synthetic demo executor**. Live bank financing
remains unavailable until the bank supplies that contract. Approval does not automatically
execute a payment. Ordinary Jinius payment notifications are documented, but step 8
remittance advice/delivery remains unverified: see [contract review](docs/jinius-remittance-advice.md).

1. **Contractor issues an invoice in Jinius** (`POST /v3/invoices`, contractor token). Status `WaitingApproval`.
2. **Backend imports it:** polls `GET /v3/invoices/payable?status=WaitingApproval&modifiedAfterDate=…` (municipality token). New invoice → our status `received`.
3. **Agent verifies each line against sensors** (section 5). Result: verdict per line, `verified_amount`, invoice status `fully_verified` or `needs_review`, short LLM summary.
4. **Officer sees the verdict and amount** on the invoice card.
5. **Officer decides:**
   - **Approve:** amount defaults to `verified_amount`; editable, but a `note` is required if it differs. Backend → Jinius `approve` → creates a `FinancingOffer` for the contractor.
   - **Reject:** `rejectionReason` required. Backend → Jinius `reject`. Only before approval.
6. **(Optional) Contractor clicks "Get paid today":** `POST /api/financing/{offer_id}/accept` → offer `accepted` → `paid`. Currently the transfer is synthetic demo only; live acceptance is 503.
7. **Officer clicks "Pay"** (a separate step from Approve, so the contractor has time to take the advance). Recipient: the contractor, or **BoC if the invoice was financed** (repays the advance).
8. **Jinius records the payment;** the contractor sees it in Jinius and on our screens.
9. **Contractor screens show live status** at every step.
10. **Public page publishes** the paid invoice: what was billed, what was verified, what was paid.

**Demo case:** 10 street-light repairs × €85 = €850 → 8 confirmed, 1 lamp still off, 1 no data → **€680 of €850, `needs_review`** → approve €680 → advance → pay.

## 4. States

### Invoice
```
received → verified (fully_verified | needs_review) → approved → [financed] → paid
                                                    ↘ rejected
```
- `rejected` is only reachable before `approved`.
- `financed` means the contractor took the advance; payment then goes to BoC.

### FinancingOffer
```
offered → accepted → paid (advance disbursed) → repaid (municipality paid)
```
- A frozen local offer is materialized on eligible approved invoice reads. Advance **95%** of the financed amount, fee **1%** of financed.
- **Financed amount:** the lower of the approved and the verified amount. The bank finances only what is proven.
- The fee is deducted from the advance: "You receive today: €639.20" (95% × €680 − €6.80). After the full €680 bank repayment, the €34 reserve is released once; contractor total €673.20. Partial repayment does not release it.

## 5. Verification rules (deterministic)
- **The same input always gives the same verdict.** Rules decide, the LLM only maps lines to devices (if the device ID is missing) and writes the summary.
- **Per-line verdict:** `confirmed` / `not_confirmed` / `no_data`. `verified_amount` = sum of `confirmed` lines × `unit_price` from the invoice. **The agent never invents prices.**
- **Freshness first:** if a device has no data or its latest data is older than 24 h → `no_data`, **never** `not_confirmed`. Example: YL1508 has been silent since 19 Feb 2026; its `last_lamp_status=False` is stale.
- **Do not use alarms as evidence:** the API returns only the last 20 per device, and ~99% are "Lost connection".

| Contract type | Device type | `confirmed` when (thresholds illustrative) | Scope |
|---|---|---|---|
| Light repair | `Lighting` | device fresh and readings after the repair window show `last_lamp_status = True` | **MVP, main demo** |
| Bin collection | `Wastebin` | `pickup_time` inside the invoice period and level drops (e.g. 73% → 8%) | **MVP, second example** |
| Camera maintenance | `Camera` | share of `CONNECTED` readings over the period ≥ SLA (e.g. 99%) | stretch |
| Info-screen maintenance | `InfoPoints` | share of `HEALTHY` readings over the period ≥ SLA | stretch |

- **History limit:** `getTelemetryRange` returns at most 1000 records; the client must split the time window (see the client prompt).
- **Lighting cutoff (rules v2):** midnight after `period.end_date` in Asia/Nicosia.
  Fresh observations through snapshot capture are accepted even days later;
  there is no first-post-repair-day restriction. Saved runs/results are not rewritten.

## 6. What the frontend needs from the backend
Exact implemented paths and fields: [`docs/backend-api.md`](docs/backend-api.md)
and generated [`docs/openapi.json`](docs/openapi.json). Session scoping, contractor
redaction, bilingual summaries, evidence panels and demo factoring are specified
in [`docs/frontend-contract.md`](docs/frontend-contract.md).

| Screen | Reads | Actions |
|---|---|---|
| Contractor: my invoices | list of the contractor's invoices: number, contract, period, `amount`, `verified_amount`, status, financing summary | — |
| Contractor: invoice | `Invoice` with lines + verdicts, approved amount + `note`, `financing` | accept financing |
| Officer: inbox | all invoices with `amount → verified_amount`, verification status, invoice status, financed flag | — |
| Officer: invoice card | `Invoice`, lines with **evidence** (repair window, latest value, last data time), LLM summary, event history, decision state | approve (`amount`, `note`), reject (`rejectionReason`), pay |
| Public | historical paid versions: publication_id, version, safe work_types/work_description, contractor, billed / verified / approved / paid / previously_paid / outstanding | — |

- **Evidence per line** should include the raw data behind the verdict (timestamps + values), so the frontend can draw a small before/after timeline.
- **Event history** per invoice: received → verified → approved / rejected (who, amount, note) → advance → paid. The unpaid part stays in history with its reason.

## 7. Conflicts and open questions (need a decision)
1. **Payment path — two documents disagree.**
   - `claude/jinius-integration.md`: municipality pays via Jinius `POST /v3/invoices/{id}/payments` (mock 1bank).
   - `specs/ui-screens.md`: payment via BoC B2B API, then `markAsPaid` in Jinius with the BoC reference.
   - **Implementation update, 28 Nov 2026:** Jinius native and direct BoC PSD2 sandbox are mutually exclusive executors. No record-only `markAsPaid` contract has been verified; external receipts use local correlation with bank proof. See [integration boundary](docs/jinius-boc-integration.md) and [sandbox setup](docs/boc-sandbox.md).
2. **Line granularity.** The Jinius e2e test uses one line `YL1508 × 10`. **Per-device verification needs one line per device** (10 lines, `quantity = 1`, `code` = device ID).
3. **Repair date per line.** Jinius lines have no date; only the invoice has `deliveryDetails.period`. Implemented: midnight after the inclusive period end in Asia/Nicosia; accept fresh later observations through capture.
4. **Pay after financing:** the financed tranche goes to the bank; full principal repayment releases the reserve. Any approved unfinanced remainder is a separate supplier payment. Implemented in synthetic demo only; no live BoC factoring API is available.
5. **Polling interval** for Jinius (no webhooks): worker defaults to 15 seconds; contractor/officer status updates use polling APIs.
