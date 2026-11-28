"""Reserve factoring arithmetic and isolated demo ledger. No live bank financing API is implied."""

from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from .errors import DomainError
from .integrations.demo import DemoJinius
from .models import FinancingOffer, FinancingTransfer, Invoice, Operation, Payment, now
from .normalization import fingerprint, money
from .repository import add_event, require_invoice, require_version
from .views import iso, operation_view


def factoring_amounts(financed):
    advance = int(
        (Decimal(financed) * Decimal("0.95")).quantize(Decimal(1), rounding=ROUND_HALF_UP)
    )
    fee = int((Decimal(financed) * Decimal("0.01")).quantize(Decimal(1), rounding=ROUND_HALF_UP))
    return {
        "financed": financed,
        "advance": advance,
        "fee": fee,
        "net_today": advance - fee,
        "reserve": financed - advance,
        "contractor_total": financed - fee,
    }


class FinancingService:
    def __init__(self, sessions, settings, jinius):
        self.sessions, self.settings, self.jinius = sessions, settings, jinius

    @property
    def demo(self):
        return (
            self.settings.financing_executor == "demo"
            and self.settings.mode == "demo"
            and self.settings.environment == "development"
            and self.settings.boc_mode == "disabled"
            and self.settings.smart_city_mode == "demo"
            and not self.settings.agent_llm_enabled
            and isinstance(self.jinius, DemoJinius)
        )

    def current(self, db, invoice):
        active = db.scalar(
            select(FinancingOffer).where(
                FinancingOffer.invoice_id == invoice.id,
                FinancingOffer.status.in_(["accepted", "paid", "unknown"]),
            )
        )
        return active or db.scalar(
            select(FinancingOffer).where(
                FinancingOffer.invoice_id == invoice.id,
                FinancingOffer.invoice_version == invoice.version,
            )
        )

    def offer(self, db, invoice):
        existing = self.current(db, invoice)
        if existing:
            return existing
        if (
            invoice.state != "approved"
            or invoice.currency != "EUR"
            or invoice.source_conflict
            or invoice.pending_operation_id
            or not invoice.verified_cents
            or not invoice.approved_cents
            or db.scalar(
                select(Payment.id)
                .where(
                    Payment.invoice_id == invoice.id,
                    Payment.status.in_(["completed", "sending", "submitted", "pending", "unknown"]),
                )
                .limit(1)
            )
        ):
            return None
        amounts = factoring_amounts(min(invoice.approved_cents, invoice.verified_cents))
        offer = FinancingOffer(
            invoice_id=invoice.id,
            invoice_version=invoice.version,
            financed_cents=amounts["financed"],
            advance_cents=amounts["advance"],
            fee_cents=amounts["fee"],
        )
        try:
            with db.begin_nested():
                db.add(offer)
                db.flush()
            return offer
        except IntegrityError:
            return self.current(db, invoice)

    def view(self, db, offer, invoice):
        amounts = {
            "financed": offer.financed_cents,
            "advance": offer.advance_cents,
            "fee": offer.fee_cents,
            "net_today": offer.advance_cents - offer.fee_cents,
            "reserve": offer.financed_cents - offer.advance_cents,
            "contractor_total": offer.financed_cents - offer.fee_cents,
        }
        transferred = list(
            db.scalars(select(FinancingTransfer).where(FinancingTransfer.offer_id == offer.id))
        )
        repaid = sum(t.amount_cents for t in transferred if t.kind == "repayment")
        released = sum(t.amount_cents for t in transferred if t.kind == "reserve_release")
        return {
            "id": offer.id,
            "invoice_id": offer.invoice_id,
            "invoice_version": offer.invoice_version,
            "currency": "EUR",
            "status": offer.status,
            **{k: money(v) for k, v in amounts.items()},
            "advance_rate": "0.95",
            "fee_rate": "0.01",
            "repaid_amount": money(repaid),
            "remainder_released": money(released),
            "reserve_released": offer.status == "repaid",
            "can_accept": self.demo
            and offer.status == "offered"
            and invoice.state == "approved"
            and invoice.version == offer.invoice_version
            and not invoice.pending_operation_id
            and not invoice.source_conflict
            and not db.scalar(
                select(Payment.id)
                .where(
                    Payment.invoice_id == invoice.id,
                    Payment.status.in_(["completed", "sending", "submitted", "pending", "unknown"]),
                )
                .limit(1)
            ),
            "execution": "synthetic_demo" if self.demo else "unavailable",
            "advance_reference": offer.advance_reference,
            "repayment_reference": offer.repayment_reference,
            "reserve_reference": offer.reserve_reference,
            "accepted_at": iso(offer.accepted_at),
            "paid_at": iso(offer.paid_at),
            "repaid_at": iso(offer.repaid_at),
        }

    def accept(self, offer_id, version, key, organization_id):
        actor = "contractor:" + organization_id
        digest = fingerprint({"action": "accept_advance", "offer_id": offer_id, "version": version})
        with self.sessions() as db:
            previous = db.scalar(
                select(Operation).where(Operation.actor == actor, Operation.key == key)
            )
            if previous:
                if previous.request_hash != digest:
                    raise DomainError(
                        "idempotency_conflict", "Key used for another advance request"
                    )
                return operation_view(previous)
            offer = db.get(FinancingOffer, offer_id)
            invoice = db.get(Invoice, offer.invoice_id) if offer else None
            if not invoice or invoice.contractor_key != organization_id:
                raise DomainError("financing_not_found", "Financing offer not found", 404)
            require_version(invoice, version)
            if not self.demo:
                raise DomainError(
                    "financing_unavailable", "Live bank factoring execution is not implemented", 503
                )
            if (
                offer.status != "offered"
                or offer.invoice_version != version
                or invoice.state != "approved"
                or invoice.pending_operation_id
                or invoice.source_conflict
                or min(invoice.approved_cents or 0, invoice.verified_cents or 0)
                != offer.financed_cents
                or db.scalar(
                    select(Payment.id)
                    .where(
                        Payment.invoice_id == invoice.id,
                        Payment.status.in_(
                            ["completed", "sending", "submitted", "pending", "unknown"]
                        ),
                    )
                    .limit(1)
                )
            ):
                raise DomainError(
                    "financing_locked", "Financing requires the current unpaid approval"
                )
            operation = Operation(
                actor=actor,
                key=key,
                action="accept_advance",
                invoice_id=invoice.id,
                request_hash=digest,
                request={"version": version, "financing_offer_id": offer.id},
            )
            db.add(operation)
            try:
                db.flush()
                locked = db.execute(
                    update(Invoice)
                    .where(
                        Invoice.id == invoice.id,
                        Invoice.pending_operation_id.is_(None),
                        Invoice.revision == invoice.revision,
                        Invoice.state == "approved",
                    )
                    .values(pending_operation_id=operation.id, revision=Invoice.revision + 1)
                )
                claimed = db.execute(
                    update(FinancingOffer)
                    .where(FinancingOffer.id == offer.id, FinancingOffer.status == "offered")
                    .values(status="accepted", accepted_at=now(), accept_operation_id=operation.id)
                )
                if locked.rowcount != 1 or claimed.rowcount != 1:
                    raise DomainError(
                        "financing_locked", "Another action claimed this financing offer"
                    )
                add_event(
                    db,
                    invoice.id,
                    "advance_accepted",
                    actor,
                    offer_id=offer.id,
                    operation_id=operation.id,
                )
                db.commit()
                operation_id = operation.id
            except IntegrityError:
                db.rollback()
                previous = db.scalar(
                    select(Operation).where(Operation.actor == actor, Operation.key == key)
                )
                if previous and previous.request_hash == digest:
                    return operation_view(previous)
                raise DomainError(
                    "financing_locked", "Another action claimed this financing offer"
                ) from None
        self.finish_demo_advance(operation_id)
        with self.sessions() as db:
            return operation_view(db.get(Operation, operation_id))

    def finish_demo_advance(self, operation_id):
        if not self.demo:
            return
        with self.sessions() as db:
            offer = db.scalar(
                select(FinancingOffer).where(FinancingOffer.accept_operation_id == operation_id)
            )
            if not offer or offer.status != "accepted":
                return
            # Claim inside the same transaction as the synthetic transfer and unlock.
            claimed = db.execute(
                update(FinancingOffer)
                .where(FinancingOffer.id == offer.id, FinancingOffer.status == "accepted")
                .values(status="paid", paid_at=now(), advance_reference="DEMO-ADV-" + operation_id)
            )
            if claimed.rowcount != 1:
                return
            reference = "DEMO-ADV-" + operation_id
            db.add(
                FinancingTransfer(
                    offer_id=offer.id,
                    kind="advance",
                    reference=reference,
                    amount_cents=offer.advance_cents - offer.fee_cents,
                )
            )
            operation = db.get(Operation, operation_id)
            operation.status, operation.response = (
                "succeeded",
                {
                    "financing_offer_id": offer.id,
                    "bank_stage": "demo_advance_paid",
                    "reference": reference,
                },
            )
            invoice = require_invoice(db, offer.invoice_id)
            if invoice.pending_operation_id == operation_id:
                invoice.pending_operation_id = None
                invoice.revision += 1
            add_event(
                db,
                invoice.id,
                "advance_paid",
                "demo_bank",
                offer_id=offer.id,
                amount=money(offer.advance_cents - offer.fee_cents),
                reference=reference,
            )
            db.commit()

    def route(self, db, invoice, amount, *, default_amount):
        offer = self.current(db, invoice)
        if not offer or offer.status not in {"accepted", "paid", "unknown"}:
            return amount, {}
        if offer.status != "paid" or not self.demo:
            raise DomainError("financing_locked", "Reconcile the financing advance before paying")
        repaid = sum(
            db.scalars(
                select(FinancingTransfer.amount_cents).where(
                    FinancingTransfer.offer_id == offer.id, FinancingTransfer.kind == "repayment"
                )
            )
        )
        due = offer.financed_cents - repaid
        if default_amount:
            amount = min(amount, due)
        if not 0 < amount <= due:
            raise DomainError(
                "invalid_payment_amount",
                "This bank repayment cannot exceed the outstanding financed amount",
                422,
            )
        return amount, {
            "financing_offer_id": offer.id,
            "payment_payee": "bank",
            "payment_payee_name": "Bank of Cyprus",
        }

    def pay_demo_bank(self, external_id, amount, operation_id, offer_id):
        if not self.demo:
            raise DomainError(
                "financing_unavailable", "No live bank factoring executor is configured", 503
            )
        return self.jinius.pay(
            external_id,
            amount,
            payee="bank",
            financing_offer_id=offer_id,
            reference="DEMO-REPAY-" + operation_id,
        )

    def record_repayment(self, db, payment, operation):
        offer_id = operation.request.get("financing_offer_id")
        if not offer_id or payment.status != "completed" or not self.demo:
            return
        offer = db.get(FinancingOffer, offer_id)
        if not offer or offer.status == "repaid":
            return
        reference = "DEMO-REPAY-" + operation.id
        if not db.scalar(
            select(FinancingTransfer.id).where(FinancingTransfer.reference == reference)
        ):
            try:
                with db.begin_nested():
                    db.add(
                        FinancingTransfer(
                            offer_id=offer.id,
                            payment_id=payment.id,
                            kind="repayment",
                            amount_cents=payment.amount_cents,
                            reference=reference,
                        )
                    )
                    db.flush()
            except IntegrityError:
                pass
        repaid = sum(
            db.scalars(
                select(FinancingTransfer.amount_cents).where(
                    FinancingTransfer.offer_id == offer.id, FinancingTransfer.kind == "repayment"
                )
            )
        )
        offer.repayment_reference = reference
        if repaid == offer.financed_cents:
            reserve = offer.financed_cents - offer.advance_cents
            reserve_ref = "DEMO-RESERVE-" + offer.id
            claimed = db.execute(
                update(FinancingOffer)
                .where(FinancingOffer.id == offer.id, FinancingOffer.status == "paid")
                .values(status="repaid", repaid_at=now(), reserve_reference=reserve_ref)
            )
            if claimed.rowcount != 1:
                return
            db.add(
                FinancingTransfer(
                    offer_id=offer.id,
                    kind="reserve_release",
                    amount_cents=reserve,
                    reference=reserve_ref,
                )
            )
            add_event(
                db,
                offer.invoice_id,
                "reserve_released",
                "demo_bank",
                offer_id=offer.id,
                amount=money(reserve),
                reference=reserve_ref,
            )

    def recover_demo(self):
        if not self.demo:
            return
        with self.sessions() as db:
            ids = list(
                db.scalars(
                    select(FinancingOffer.accept_operation_id).where(
                        FinancingOffer.status == "accepted"
                    )
                )
            )
        for operation_id in ids:
            self.finish_demo_advance(operation_id)
        with self.sessions() as db:
            for payment in db.scalars(
                select(Payment).where(
                    Payment.status == "completed", Payment.operation_id.is_not(None)
                )
            ):
                self.record_repayment(db, payment, db.get(Operation, payment.operation_id))
            db.commit()
