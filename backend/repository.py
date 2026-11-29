from datetime import date

from sqlalchemy import func, select

from .bank_repository import observe_boc_jinius_receipt
from .errors import DomainError
from .models import Event, Invoice, InvoiceLine, Payment, SourceSnapshot, VerificationRun
from .normalization import money, normalize_invoice, normalize_payment, payment_records
from .publication import record_completed_payments


def add_event(db, invoice_id, kind, actor, **data):
    db.add(Event(invoice_id=invoice_id, kind=kind, actor=actor, data=data))


def require_invoice(db, invoice_id):
    invoice = db.get(Invoice, invoice_id)
    if invoice is None:
        raise DomainError("invoice_not_found", "Invoice not found", 404)
    return invoice


def require_version(invoice, version):
    if invoice.version != version:
        raise DomainError("stale_version", "Invoice changed; reload before continuing")


def current_lines(db, invoice):
    return list(
        db.scalars(
            select(InvoiceLine)
            .where(
                InvoiceLine.invoice_id == invoice.id, InvoiceLine.invoice_version == invoice.version
            )
            .order_by(InvoiceLine.position)
        )
    )


def sync_payments(db, invoice, raw):
    for record in payment_records(raw):
        if record.get("currency", invoice.currency) != invoice.currency:
            raise DomainError(
                "payment_currency_mismatch", "Provider payment currency does not match invoice", 502
            )
        data = normalize_payment(record)
        payment = db.scalar(select(Payment).where(Payment.external_id == data["external_id"]))
        if payment is not None and payment.invoice_id != invoice.id:
            raise DomainError(
                "payment_invoice_mismatch", "Provider payment belongs to a different invoice", 502
            )
        if payment is not None and payment.amount_cents != data["amount_cents"]:
            invoice.source_conflict = True
            add_event(db, invoice.id, "payment_conflict", "jinius", payment_id=payment.id)
            continue
        if observe_boc_jinius_receipt(db, invoice, payment, data):
            continue
        if payment is None:
            payment = Payment(invoice_id=invoice.id, currency=invoice.currency, **data)
            db.add(payment)
            db.flush()
            add_event(
                db,
                invoice.id,
                "payment_observed",
                "jinius",
                payment_id=payment.id,
                status=payment.status,
            )
            invoice.revision += 1
        elif payment.status != data["status"]:
            if payment.status == "completed":
                continue  # A late pending response must not undo a confirmed payment.
            payment.status, payment.raw = data["status"], data["raw"]
            payment.reference = data["reference"]
            add_event(
                db,
                invoice.id,
                "payment_updated",
                "jinius",
                payment_id=payment.id,
                status=payment.status,
            )
            invoice.revision += 1
        elif payment.reference is None and data["reference"] is not None:
            # The provider's reference can arrive after the payment itself.
            payment.reference = data["reference"]
            invoice.revision += 1
    check_payment_limits(db, invoice)
    record_completed_payments(db, invoice.id)


def check_payment_limits(db, invoice):
    db.flush()
    paid = db.scalar(
        select(func.coalesce(func.sum(Payment.amount_cents), 0)).where(
            Payment.invoice_id == invoice.id, Payment.status == "completed"
        )
    )
    ceiling = (
        min(invoice.amount_cents, invoice.approved_cents)
        if invoice.approved_cents is not None
        else invoice.amount_cents
    )
    if paid > ceiling and not invoice.source_conflict:
        invoice.source_conflict = True
        invoice.revision += 1
        add_event(
            db,
            invoice.id,
            "payment_exceeds_authorization",
            "jinius",
            paid_amount=money(paid),
            approved_amount=money(invoice.approved_cents),
        )


def ingest_invoice(db, raw):
    data = normalize_invoice(raw)
    invoice = db.scalar(select(Invoice).where(Invoice.external_id == data["external_id"]))
    created = invoice is None
    changed = created or invoice.source_fingerprint != data["source_fingerprint"]
    if created:
        invoice = Invoice(external_id=data["external_id"], version=1, revision=1)
        db.add(invoice)
    elif changed and (invoice.state == "approved" or invoice.pending_operation_id):
        archive_source(db, invoice, data)
        if not invoice.source_conflict:
            add_event(db, invoice.id, "source_changed_after_decision", "jinius")
        invoice.source_conflict = True
        invoice.revision += 1
        invoice.raw, invoice.source_status = data["raw"], data["source_status"]
        sync_payments(db, invoice, raw)
        return invoice
    elif changed:
        invoice.revision += 1
        invoice.version += 1
        invoice.verification_status, invoice.verified_cents = "pending", None
        invoice.summary, invoice.latest_run_id = None, None
        for run in db.scalars(
            select(VerificationRun).where(
                VerificationRun.invoice_id == invoice.id,
                VerificationRun.status.in_(["queued", "collecting", "ready"]),
            )
        ):
            run.status = "superseded"
    if changed:
        for field in (
            "number",
            "contractor",
            "contractor_key",
            "contract_number",
            "currency",
            "amount_cents",
            "pricing_supported",
            "source_fingerprint",
        ):
            setattr(invoice, field, data[field])
        invoice.period_start = (
            date.fromisoformat(data["period_start"]) if data["period_start"] else None
        )
        invoice.period_end = date.fromisoformat(data["period_end"]) if data["period_end"] else None
        invoice.raw, invoice.source_status = data["raw"], data["source_status"]
        db.flush()
        for line in data["lines"]:
            db.add(InvoiceLine(invoice_id=invoice.id, invoice_version=invoice.version, **line))
        add_event(
            db,
            invoice.id,
            "received" if created else "source_updated",
            "jinius",
            version=invoice.version,
        )
    else:
        if invoice.source_status != data["source_status"]:
            add_event(
                db, invoice.id, "source_status_updated", "jinius", status=data["source_status"]
            )
        invoice.raw, invoice.source_status = data["raw"], data["source_status"]
    sync_payments(db, invoice, raw)
    archive_source(db, invoice, data)
    return invoice


def archive_source(db, invoice, data):
    if (
        db.scalar(
            select(SourceSnapshot.id).where(
                SourceSnapshot.invoice_id == invoice.id,
                SourceSnapshot.fingerprint == data["source_fingerprint"],
            )
        )
        is None
    ):
        db.add(
            SourceSnapshot(
                invoice_id=invoice.id, fingerprint=data["source_fingerprint"], raw=data["raw"]
            )
        )
