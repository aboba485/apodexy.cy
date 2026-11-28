"""Frozen spending history. Never publish current provider text or LLM prose.

Additive tables allow upgrades of the existing SQLite database. Legacy approvals
are reconstructed from successful operation receipts and immutable verification
runs, rather than from a possibly changed Invoice.raw.
"""

import html
import logging
import re
import unicodedata
from datetime import UTC

from sqlalchemy import func, select

from .api_models import PublicInvoiceSnapshot
from .errors import DomainError
from .models import (
    Evidence,
    InvoiceLine,
    InvoicePublication,
    Operation,
    Payment,
    PublishedPayment,
    VerificationRun,
    now,
)
from .normalization import cents, money, normalize_invoice

logger = logging.getLogger(__name__)
WORK_LABELS = {
    "lighting": "Обслуживание освещения",
    "waste_collection": "Вывоз отходов",
    "other": "Работы по счёту; категория не установлена",
}
DEVICE_WORK = {"Lighting": "lighting", "Wastebin": "waste_collection"}
SENSITIVE = re.compile(
    r"(?:\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]){11,30}\b|\b(?:CY)?\d{8}[A-Z]\b|"
    r"\b\d{7,}\b|\bsk-[\w-]+|[\w.+-]+@[\w.-]+|https?://|www\.|"
    r"api[ _-]?key|password|secret|token|iban|swift|\bbic\b)",
    re.IGNORECASE,
)


def public_label(value, fallback=None):
    if not value:
        return fallback
    value = unicodedata.normalize("NFKC", html.unescape(str(value)))
    value = re.sub(r"<[^>]*>", " ", value)
    value = " ".join(
        "".join(c if not unicodedata.category(c).startswith("C") else " " for c in value).split()
    )
    if SENSITIVE.search(value):
        return fallback
    value = "".join(c for c in value if c.isalnum() or c in " &'’.,()/+-:#")[:160].strip()
    return value or fallback


def _utc(value):
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def _publication_for_payment(db, payment):
    operation = db.get(Operation, payment.operation_id) if payment.operation_id else None
    query = select(InvoicePublication).where(InvoicePublication.invoice_id == payment.invoice_id)
    if operation:
        return db.scalar(
            query.where(InvoicePublication.invoice_version == operation.request["version"])
        )
    publication = db.scalar(
        query.where(InvoicePublication.approved_at <= payment.created_at).order_by(
            InvoicePublication.approved_at.desc(), InvoicePublication.id
        )
    )
    if publication:
        return publication
    # A provider payment can predate the local human approval. Use the single
    # approved version only; do not guess between multiple historical versions.
    candidates = list(db.scalars(query.limit(2)))
    return candidates[0] if len(candidates) == 1 else None


def record_approval(db, operation, *, approved_at=None):
    """Call in the approval transaction; existing snapshots are never replaced."""
    version = operation.request["version"]
    existing = db.scalar(
        select(InvoicePublication).where(
            InvoicePublication.invoice_id == operation.invoice_id,
            InvoicePublication.invoice_version == version,
        )
    )
    if existing:
        return existing
    data = normalize_invoice(operation.response)
    approved_at = approved_at or now()
    run = db.scalar(
        select(VerificationRun)
        .where(
            VerificationRun.invoice_id == operation.invoice_id,
            VerificationRun.invoice_version == version,
            VerificationRun.status == "completed",
            VerificationRun.completed_at <= approved_at,
        )
        .order_by(VerificationRun.completed_at.desc(), VerificationRun.id)
    )
    verified, not_confirmed, no_data, work_types = None, None, None, {"other"}
    if run:
        confirmed = {
            line["line_id"] for line in run.result["lines"] if line["verdict"] == "confirmed"
        }
        lines = list(
            db.scalars(
                select(InvoiceLine).where(
                    InvoiceLine.invoice_id == operation.invoice_id,
                    InvoiceLine.invoice_version == version,
                )
            )
        )
        verified = sum(line.amount_cents for line in lines if line.id in confirmed)
        verdicts = {line["line_id"]: line["verdict"] for line in run.result["lines"]}
        not_confirmed = sum(
            line.amount_cents for line in lines if verdicts.get(line.id) == "not_confirmed"
        )
        no_data = sum(line.amount_cents for line in lines if verdicts.get(line.id) == "no_data")
        evidence = db.scalars(select(Evidence).where(Evidence.run_id == run.id))
        # Only structured sensor types linked to this version, never descriptions.
        by_id = {line.id: line.device_id for line in lines}
        work_types = {
            DEVICE_WORK.get(item.data.get("device", {}).get("type"), "other")
            for item in evidence
            if item.line_id in by_id
            and item.device_id
            and item.device_id == by_id[item.line_id]
            and item.data.get("device", {}).get("name") == item.device_id
        } or {"other"}
    previously_paid = 0
    for payment in db.scalars(
        select(Payment).where(
            Payment.invoice_id == operation.invoice_id, Payment.status == "completed"
        )
    ):
        previous = _publication_for_payment(db, payment)
        if (
            previous
            and previous.invoice_version < version
            and _utc(payment.updated_at) <= _utc(approved_at)
        ):
            previously_paid += payment.amount_cents
    work_types = sorted(work_types)
    snapshot = PublicInvoiceSnapshot(
        number=public_label(data["number"], "Счёт"),
        contractor=public_label(data["contractor"], "Подрядчик"),
        contract_number=public_label(data["contract_number"]),
        period={"start_date": data["period_start"], "end_date": data["period_end"]},
        currency=data["currency"],
        billed_amount=money(data["amount_cents"]),
        verified_amount=money(verified),
        not_confirmed_amount=money(not_confirmed),
        no_data_amount=money(no_data),
        approved_amount=money(operation.request["amount_cents"]),
        previously_paid_amount=money(previously_paid),
        work_types=work_types,
        work_description="; ".join(WORK_LABELS[k] for k in work_types) + ".",
    )
    publication = InvoicePublication(
        invoice_id=operation.invoice_id,
        invoice_version=version,
        operation_id=operation.id,
        snapshot=snapshot.model_dump(mode="json"),
        approved_at=approved_at,
    )
    db.add(publication)
    db.flush()
    return publication


def record_completed_payments(db, invoice_id):
    db.flush()
    for payment in db.scalars(
        select(Payment).where(Payment.invoice_id == invoice_id, Payment.status == "completed")
    ):
        if db.get(PublishedPayment, payment.id) is not None:
            continue
        publication = _publication_for_payment(db, payment)
        if publication is None or payment.currency != publication.snapshot["currency"]:
            continue  # Missing historical proof must not be replaced with new source data.
        recorded = db.scalar(
            select(func.coalesce(func.sum(PublishedPayment.amount_cents), 0)).where(
                PublishedPayment.publication_id == publication.id
            )
        )
        available = min(
            cents(publication.snapshot["billed_amount"]),
            cents(publication.snapshot["approved_amount"]),
        ) - cents(publication.snapshot["previously_paid_amount"])
        if payment.amount_cents <= 0 or recorded + payment.amount_cents > available:
            continue  # Keep already published spending, quarantine a new unauthorized excess.
        db.add(
            PublishedPayment(
                payment_id=payment.id,
                publication_id=publication.id,
                amount_cents=payment.amount_cents,
            )
        )


def upgrade_publication_history(sessions):
    """Idempotent, transactional backfill after create_all adds the new tables."""
    with sessions() as db:
        if db.bind.dialect.name == "sqlite":
            # Serialize the migration when API and worker are launched together.
            db.connection().exec_driver_sql("BEGIN IMMEDIATE")
        approvals = db.scalars(
            select(Operation)
            .where(Operation.action == "approve", Operation.status == "succeeded")
            .order_by(Operation.updated_at, Operation.id)
        )
        invoice_ids = set()
        for operation in approvals:
            try:
                record_approval(db, operation, approved_at=operation.updated_at)
                invoice_ids.add(operation.invoice_id)
            except (KeyError, ValueError, TypeError, DomainError):
                logger.warning(
                    "Cannot reconstruct public approval %s; historical receipt required",
                    operation.id,
                )
        for invoice_id in invoice_ids:
            record_completed_payments(db, invoice_id)
        db.commit()


def public_page(db, limit, offset):
    total = db.scalar(select(func.count(func.distinct(PublishedPayment.publication_id))))
    records = db.execute(
        select(InvoicePublication, func.sum(PublishedPayment.amount_cents))
        .join(PublishedPayment, PublishedPayment.publication_id == InvoicePublication.id)
        .group_by(InvoicePublication.id)
        .order_by(InvoicePublication.approved_at.desc(), InvoicePublication.id)
        .limit(limit)
        .offset(offset)
    )
    items = []
    for publication, paid in records:
        snapshot = PublicInvoiceSnapshot.model_validate(publication.snapshot).model_dump(
            mode="json"
        )
        items.append(
            {
                **snapshot,
                "id": publication.invoice_id,
                "publication_id": publication.id,
                "version": publication.invoice_version,
                "paid_amount": money(paid),
                "outstanding_amount": money(
                    max(
                        0,
                        cents(snapshot["billed_amount"])
                        - cents(snapshot["previously_paid_amount"])
                        - paid,
                    )
                ),
            }
        )
    return {"items": items, "total": total, "limit": limit, "offset": offset}
