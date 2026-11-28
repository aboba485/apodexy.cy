"""Read-only handoff to the bank integration; this is not a payment authorization.

Jinius and BoC have separate executors. Jinius POST /payments initiates a transfer;
it cannot be used to record a transfer that a separate BoC client already sent.
"""

from typing import Literal

from pydantic import BaseModel

from .errors import DomainError
from .normalization import cents, fingerprint, money, normalize_invoice
from .views import invoice_view


class PaymentContextOut(BaseModel):
    schema_version: Literal[1] = 1
    invoice_id: str
    jinius_invoice_id: str
    invoice_number: str
    invoice_version: int
    invoice_revision: int
    executor: Literal["jinius", "boc"]
    currency: str
    billed_amount: str
    approved_amount: str | None
    paid_amount: str
    reserved_amount: str
    available_amount: str
    payer_tin: str
    beneficiary_tin: str
    beneficiary_name: str
    pending_operation_id: str | None
    local_checks_passed: bool
    blockers: list[str]
    bank_connection_status: Literal["not_checked"] = "not_checked"
    beneficiary_account_status: Literal["not_checked"] = "not_checked"
    context_hash: str


def payment_capabilities(settings):
    return {
        "executor": settings.payment_executor,
        "submission_implemented": settings.payment_executor == "jinius"
        or settings.boc_mode == "sandbox",
        "bank_connection_status": "not_checked",
        "beneficiary_account_status": "not_checked",
        "external_settlement_recording": "not_implemented",
        "jinius_payment_endpoint_effect": "initiates_bank_payment",
        "invoice_payment_notifications": "documented_provider_managed",
        "remittance_advice": "unverified",
        "remittance_delivery_tracking": "unavailable",
    }


def require_jinius_executor(executor):
    if executor != "jinius":
        raise DomainError(
            "payment_executor_unavailable",
            "Direct BoC execution is not configured; no payment was sent to Jinius",
            503,
        )


def payment_context(db, invoice, settings):
    view = invoice_view(db, invoice)
    payer_tin = normalize_invoice(invoice.raw)["buyer_key"]
    blockers = []
    if invoice.pending_operation_id:
        blockers.append("pending_operation")
    if invoice.source_conflict:
        blockers.append("source_changed")
    if invoice.source_status in {"Rejected", "Voided"}:
        blockers.append("source_closed")
    if invoice.state != "approved":
        blockers.append("approval_required")
    if cents(view["approved_remaining"]) <= 0:
        blockers.append("no_approved_remainder")
    if settings.payment_executor == "boc" and settings.boc_mode == "disabled":
        blockers.append("payment_executor_unavailable")
    if view["payment_reconciliation_required"]:
        blockers.append("payment_reconciliation_required")
    if payer_tin != settings.municipality_tin:
        blockers.append("payer_mismatch")
    if invoice.contractor_key != settings.contractor_tin:
        blockers.append("beneficiary_mismatch")
    # Bind the snapshot to balances, version, revision, parties and executor.
    # The executor must still revalidate and atomically reserve before a write.
    context = {
        "schema_version": 1,
        "invoice_id": invoice.id,
        "jinius_invoice_id": invoice.external_id,
        "invoice_number": invoice.number,
        "invoice_version": invoice.version,
        "invoice_revision": invoice.revision,
        "executor": settings.payment_executor,
        "currency": invoice.currency,
        "billed_amount": money(invoice.amount_cents),
        "approved_amount": money(invoice.approved_cents),
        "paid_amount": view["paid_amount"],
        "reserved_amount": view["reserved_amount"],
        "available_amount": view["approved_remaining"],
        "payer_tin": payer_tin,
        "beneficiary_tin": invoice.contractor_key,
        "beneficiary_name": invoice.contractor,
        "pending_operation_id": invoice.pending_operation_id,
        "local_checks_passed": not blockers,
        "blockers": blockers,
    }
    return PaymentContextOut(**context, context_hash=fingerprint(context))
