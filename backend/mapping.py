"""Versioned batch mapping shared by the officer API and the analysis worker."""

from sqlalchemy import select, update

from .errors import DomainError
from .models import Invoice, InvoiceLine, VerificationRun
from .repository import add_event, current_lines, require_invoice, require_version
from .views import invoice_view


def apply_mapping(sessions, invoice_id, version, mapping, actor, *, provenance=None):
    with sessions() as db:
        invoice = require_invoice(db, invoice_id)
        require_version(invoice, version)
        if invoice.state != "received" or invoice.pending_operation_id or invoice.source_conflict:
            raise DomainError("invoice_locked", "Mapping can only change before a decision")
        lines = current_lines(db, invoice)
        if not mapping or not set(mapping).issubset({line.id for line in lines}):
            raise DomainError("line_not_found", "Current invoice line not found", 404)
        new_version = invoice.version + 1
        changed = db.execute(
            update(Invoice)
            .where(
                Invoice.id == invoice.id,
                Invoice.revision == invoice.revision,
                Invoice.pending_operation_id.is_(None),
                Invoice.state == "received",
                Invoice.source_conflict.is_(False),
            )
            .values(
                version=new_version,
                revision=Invoice.revision + 1,
                latest_run_id=None,
                verified_cents=None,
                verification_status="pending",
                summary=None,
            )
        )
        if changed.rowcount != 1:
            raise DomainError("invoice_busy", "Invoice changed during mapping")
        for run in db.scalars(
            select(VerificationRun).where(
                VerificationRun.invoice_id == invoice.id,
                VerificationRun.status.in_(["queued", "collecting", "ready"]),
            )
        ):
            run.status = "superseded"
        for line in lines:
            copied = {
                key: getattr(line, key)
                for key in (
                    "position",
                    "code",
                    "description",
                    "quantity",
                    "unit",
                    "unit_price",
                    "amount_cents",
                    "raw",
                    "device_id",
                )
            }
            if line.id in mapping:
                copied["device_id"] = mapping[line.id]
                add_event(
                    db,
                    invoice.id,
                    "device_mapped",
                    actor,
                    previous_line_id=line.id,
                    device_id=mapping[line.id],
                    version=new_version,
                    provenance=provenance,
                )
            db.add(InvoiceLine(invoice_id=invoice.id, invoice_version=new_version, **copied))
        db.commit()
        return invoice_view(db, invoice, detail=True)
