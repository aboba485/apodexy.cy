"""Keep BoC settlement and Jinius invoice receipts distinct until proven correlated."""

from sqlalchemy import select

from .errors import DomainError
from .models import BocPayment, Event, JiniusPaymentObservation, Payment


def payment_reconciliation_required(db, invoice_id):
    return (
        db.scalar(
            select(JiniusPaymentObservation.external_id)
            .where(
                JiniusPaymentObservation.invoice_id == invoice_id,
                JiniusPaymentObservation.linked_payment_id.is_(None),
                JiniusPaymentObservation.status.in_(
                    ["completed", "pending", "unknown", "submitted"]
                ),
            )
            .limit(1)
        )
        is not None
    )


def observe_boc_jinius_receipt(db, invoice, payment, data):
    bank = db.get(BocPayment, payment.operation_id) if payment and payment.operation_id else None
    if bank:
        # A Jinius receipt cannot confirm a separate bank's transfer.
        bank.jinius_sync_status = (
            "confirmed" if data["status"] == "completed" else "observed_" + data["status"]
        )
        return True
    if payment is not None:
        return False  # Existing native Jinius payments retain their own executor.
    if (
        db.scalar(
            select(BocPayment.operation_id)
            .join(Payment, Payment.id == BocPayment.payment_id)
            .where(Payment.invoice_id == invoice.id)
            .limit(1)
        )
        is None
    ):
        return False
    observation = db.get(JiniusPaymentObservation, data["external_id"])
    if observation is None:
        observation = JiniusPaymentObservation(
            external_id=data["external_id"],
            invoice_id=invoice.id,
            amount_cents=data["amount_cents"],
            currency=invoice.currency,
            status=data["status"],
            raw=data["raw"],
        )
        db.add(observation)
        db.add(
            Event(
                invoice_id=invoice.id,
                kind="unmatched_jinius_payment",
                actor="jinius",
                data={"external_payment_id": data["external_id"]},
            )
        )
    else:
        if observation.invoice_id != invoice.id:
            raise DomainError("payment_invoice_mismatch", "Receipt belongs to another invoice", 502)
        observation.status, observation.raw = data["status"], data["raw"]
        observation.amount_cents, observation.currency = data["amount_cents"], invoice.currency
    return True
