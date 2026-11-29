"""Human decisions and durable, idempotent Jinius writes.

The operation and invoice lock are committed BEFORE the network call. Unknown
outcomes retain the lock; neither a retry nor a process restart re-sends money.
"""

from datetime import timedelta

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from .bank_repository import payment_reconciliation_required
from .errors import DomainError, UpstreamError
from .models import BocPayment, Invoice, Operation, Payment, now
from .normalization import (
    cents,
    fingerprint,
    money,
    normalize_invoice,
    normalize_payment,
    payment_records,
    unwrap_invoice,
)
from .payment_contract import payment_context, require_jinius_executor
from .publication import record_approval, record_completed_payments
from .repository import (
    add_event,
    check_payment_limits,
    ingest_invoice,
    require_invoice,
    require_version,
)
from .views import invoice_view, operation_view


class WorkflowService:
    def __init__(self, sessions, jinius, settings, boc=None, financing=None):
        self.sessions, self.jinius, self.settings = sessions, jinius, settings
        self.boc = boc
        self.financing = financing

    def refresh(self, invoice_id):
        with self.sessions() as db:
            external_id = require_invoice(db, invoice_id).external_id
        raw = self.jinius.get_invoice(external_id)
        with self.sessions() as db:
            invoice = ingest_invoice(db, raw)
            db.commit()
            return invoice_view(db, invoice, detail=True)

    def payment_context(self, invoice_id):
        # Read upstream billing and payment status; never initiate a bank instruction.
        self.refresh(invoice_id)
        with self.sessions() as db:
            return payment_context(db, require_invoice(db, invoice_id), self.settings)

    def perform(self, action, invoice_id, request, key, actor):
        data = request.model_dump(mode="json")
        digest = fingerprint({"action": action, "invoice_id": invoice_id, "data": data})
        with self.sessions() as db:
            previous = db.scalar(
                select(Operation).where(Operation.actor == actor, Operation.key == key)
            )
            if previous:
                if previous.request_hash != digest:
                    raise DomainError(
                        "idempotency_conflict", "This key was used for a different request"
                    )
                return operation_view(previous)
        # Refresh upstream status, billing and payments before making a decision.
        if invoice_id:
            self.refresh(invoice_id)
        with self.sessions() as db:
            invoice = require_invoice(db, invoice_id) if invoice_id else None
            if invoice:
                require_version(invoice, request.version)
                if payment_reconciliation_required(db, invoice.id):
                    raise DomainError(
                        "payment_reconciliation_required",
                        "Correlate the unmatched Jinius and BoC receipts before further actions",
                    )
                if invoice.source_conflict or invoice.pending_operation_id:
                    raise DomainError(
                        "invoice_locked", "Resolve the source change or pending operation first"
                    )
                if invoice.source_status in {"Rejected", "Voided"}:
                    raise DomainError("source_closed", "Jinius has rejected or voided this invoice")
                if action in {"approve", "reject"} and invoice.state != "received":
                    raise DomainError(
                        "decision_already_made",
                        "An approved/rejected invoice cannot be decided again",
                    )
                if action == "approve":
                    if invoice.verified_cents is None:
                        raise DomainError(
                            "verification_required", "Store a verification result before approval"
                        )
                    if not invoice.pricing_supported:
                        raise DomainError(
                            "unsupported_pricing",
                            "Invoice totals include unallocated tax/discounts; resolve line pricing first",
                        )
                    amount = (
                        invoice.verified_cents if request.amount is None else cents(request.amount)
                    )
                    if not 0 < amount <= invoice.amount_cents:
                        raise DomainError(
                            "invalid_approval_amount",
                            "Approval must be positive and within the billed total",
                            422,
                        )
                    if amount < cents(invoice_view(db, invoice)["paid_amount"]):
                        raise DomainError(
                            "approval_below_paid",
                            "Approval cannot be below payments already completed",
                            422,
                        )
                    if amount != invoice.verified_cents and not request.note:
                        raise DomainError(
                            "override_note_required",
                            "A note is required when changing the verified amount",
                            422,
                        )
                    data["amount_cents"] = amount
                if action == "reject" and invoice.source_status not in {
                    "WaitingApproval",
                    "InReview",
                }:
                    raise DomainError(
                        "source_not_rejectable", "Only an unapproved Jinius invoice can be rejected"
                    )
                if action == "pay":
                    if (
                        normalize_invoice(invoice.raw)["buyer_key"]
                        != self.settings.municipality_tin
                        or invoice.contractor_key != self.settings.contractor_tin
                    ):
                        raise DomainError(
                            "payment_parties_mismatch",
                            "Payment parties must match the configured municipality and contractor",
                            422,
                        )
                    if invoice.state != "approved":
                        raise DomainError(
                            "approval_required", "A human approval is required before payment"
                        )
                    view = invoice_view(db, invoice)
                    available = cents(view["approved_remaining"])
                    if available <= 0:
                        if cents(view["reserved_amount"]) > 0:
                            raise DomainError(
                                "payment_pending",
                                "The approved balance is reserved by a pending payment",
                            )
                        raise DomainError("already_paid", "No unreserved approved balance remains")
                    amount = available if request.amount is None else cents(request.amount)
                    if self.financing:
                        amount, routing = self.financing.route(
                            db, invoice, amount, default_amount=request.amount is None
                        )
                        data.update(routing)
                    if not 0 < amount <= available:
                        raise DomainError(
                            "invalid_payment_amount",
                            "Payment exceeds the unreserved approved remainder",
                            422,
                        )
                    data["amount_cents"] = amount
                    data.setdefault("payment_payee", "contractor")
                    data.setdefault("payment_payee_name", invoice.contractor)
                    if self.settings.payment_executor == "boc":
                        if (
                            self.boc is None
                            or self.boc.client is None
                            or self.settings.boc_mode == "disabled"
                        ):
                            require_jinius_executor("boc")
                        data["boc_connection_id"] = self.boc.preflight(db, invoice, amount)
                    data["payment_executor"] = self.settings.payment_executor
            else:
                normalized = normalize_invoice({**request.payload, "id": "validation-only"})
                if normalized["contractor_key"] != self.settings.contractor_tin:
                    raise DomainError(
                        "seller_mismatch", "Invoice seller must be the configured contractor", 403
                    )
                if normalized["buyer_key"] != self.settings.municipality_tin:
                    raise DomainError(
                        "buyer_mismatch",
                        "Invoice must be addressed to the configured municipality",
                        422,
                    )
                if db.scalar(
                    select(Invoice).where(
                        Invoice.number == normalized["number"],
                        Invoice.contractor_key == normalized["contractor_key"],
                    )
                ):
                    raise DomainError(
                        "duplicate_invoice_number", "This contractor invoice number already exists"
                    )
                # An unresolved creation must not be duplicated with a new key.
                ambiguous = db.scalar(
                    select(Operation).where(
                        Operation.actor == actor,
                        Operation.action == "create",
                        Operation.request_hash == digest,
                        Operation.status.in_(["sending", "unknown"]),
                    )
                )
                if ambiguous:
                    raise DomainError(
                        "creation_outcome_unknown", "Reconcile the earlier invoice creation first"
                    )
            operation = Operation(
                invoice_id=invoice_id,
                actor=actor,
                key=key,
                action=action,
                request_hash=digest,
                request=data,
            )
            if action == "create":
                operation.resource_key = fingerprint(
                    {
                        "seller": normalized["contractor_key"],
                        "buyer": normalized["buyer_key"],
                        "number": normalized["number"],
                    }
                )
            db.add(operation)
            try:
                db.flush()
                if invoice:
                    claimed = db.execute(
                        update(Invoice)
                        .where(
                            Invoice.id == invoice.id,
                            Invoice.version == request.version,
                            Invoice.pending_operation_id.is_(None),
                            Invoice.source_conflict.is_(False),
                            Invoice.revision == invoice.revision,
                        )
                        .values(pending_operation_id=operation.id, revision=Invoice.revision + 1)
                    )
                    if claimed.rowcount != 1:
                        raise DomainError("invoice_busy", "Another request changed this invoice")
                    if action == "pay":
                        payment = Payment(
                            invoice_id=invoice.id,
                            operation_id=operation.id,
                            amount_cents=data["amount_cents"],
                            currency=invoice.currency,
                        )
                        db.add(payment)
                        if data["payment_executor"] == "boc":
                            db.flush()
                            self.boc.prepare(db, operation, payment, data["boc_connection_id"])
                    add_event(
                        db, invoice.id, f"{action}_requested", actor, operation_id=operation.id
                    )
                db.commit()
            except IntegrityError as error:
                db.rollback()
                previous = db.scalar(
                    select(Operation).where(Operation.actor == actor, Operation.key == key)
                )
                if previous and previous.request_hash == digest:
                    return operation_view(previous)
                raise DomainError(
                    "idempotency_conflict", "A concurrent request already used this key"
                ) from error
            operation_id = operation.id
        self._dispatch(operation_id)
        with self.sessions() as db:
            return operation_view(db.get(Operation, operation_id))

    def _dispatch(self, operation_id):
        with self.sessions() as db:
            operation = db.get(Operation, operation_id)
            invoice = db.get(Invoice, operation.invoice_id) if operation.invoice_id else None
            external_id = invoice.external_id if invoice else None
            action, request = operation.action, operation.request
        accepted = False
        receipt = None
        try:
            if action == "create":
                receipt = self.jinius.create_invoice(request["payload"])
                accepted = True
                raw = unwrap_invoice(receipt)
                if not raw.get("lineItems"):
                    raw = self.jinius.get_invoice(
                        str(raw.get("id") or raw["invoiceId"]), "contractor"
                    )
                with self.sessions() as db:
                    operation = db.get(Operation, operation_id)
                    invoice = ingest_invoice(db, raw)
                    operation.invoice_id = invoice.id
                    operation.status, operation.response = "succeeded", receipt
                    add_event(db, invoice.id, "created", operation.actor, operation_id=operation.id)
                    db.commit()
                return
            if action == "pay":
                if request.get("payment_executor") == "boc":
                    self.boc.initiate(operation_id)
                    return
                # Legacy operations predate executor snapshots and belong to Jinius.
                require_jinius_executor(request.get("payment_executor", "jinius"))
                receipt = (
                    self.financing.pay_demo_bank(
                        external_id,
                        money(request["amount_cents"]),
                        operation_id,
                        request["financing_offer_id"],
                    )
                    if request.get("financing_offer_id")
                    else self.jinius.pay(external_id, money(request["amount_cents"]))
                )
                accepted = True
                candidate = (
                    receipt.get("payment", receipt) if isinstance(receipt, dict) else receipt
                )
                normalized = normalize_payment(candidate)
                if normalized["amount_cents"] != request["amount_cents"]:
                    raise UpstreamError(
                        "Jinius payment amount differs from the request", ambiguous=True
                    )
                if candidate.get("currency", invoice.currency) != invoice.currency:
                    raise UpstreamError(
                        "Jinius payment currency differs from the request", ambiguous=True
                    )
                with self.sessions() as db:
                    operation = db.get(Operation, operation_id)
                    invoice = require_invoice(db, operation.invoice_id)
                    payment = db.scalar(select(Payment).where(Payment.operation_id == operation.id))
                    imported = db.scalar(
                        select(Payment).where(Payment.external_id == normalized["external_id"])
                    )
                    if imported and imported.id != payment.id:
                        if imported.invoice_id != invoice.id or imported.operation_id is not None:
                            raise UpstreamError(
                                "Provider payment ID is already linked elsewhere", ambiguous=True
                            )
                        db.delete(payment)
                        db.flush()
                        imported.operation_id = operation.id
                        payment = imported
                    payment.external_id = normalized["external_id"]
                    if payment.status != "completed":
                        payment.status, payment.raw = normalized["status"], normalized["raw"]
                    payment.reference = normalized["reference"]
                    operation.response = receipt
                    if payment.status == "unknown":
                        operation.status, operation.error = (
                            "unknown",
                            "Unknown provider payment status; reconcile",
                        )
                    else:
                        operation.status = "failed" if payment.status == "rejected" else "succeeded"
                        invoice.pending_operation_id = None
                    invoice.revision += 1
                    add_event(
                        db,
                        invoice.id,
                        "payment_updated",
                        "jinius",
                        payment_id=payment.id,
                        status=payment.status,
                        operation_id=operation.id,
                    )
                    check_payment_limits(db, invoice)
                    if self.financing:
                        self.financing.record_repayment(db, payment, operation)
                    record_completed_payments(db, invoice.id)
                    db.commit()
                return
            if action == "approve":
                if invoice.source_status != "Approved":
                    self.jinius.approve(external_id)
            else:
                self.jinius.reject(external_id, request["rejection_reason"])
            accepted = True
            # An accepted HTTP request is not proof that the provider changed status.
            raw = self.jinius.get_invoice(external_id)
            if not self._finish_decision(operation_id, raw):
                self._fail(operation_id, True, "Decision not confirmed by Jinius; reconcile")
        except UpstreamError as error:
            self._fail(operation_id, error.ambiguous or accepted, str(error))
        except Exception:
            # The provider may already have accepted the write. Keep the durable lock.
            self._fail(
                operation_id, True, "Unrecognized provider response; reconcile before retrying"
            )
            if action == "pay" and isinstance(receipt, (dict, list)):
                # Keep the answer nobody could read: it is the only record of its shape.
                with self.sessions() as db:
                    db.get(Operation, operation_id).response = receipt
                    db.commit()

    def _observed_payment_id(self, db, operation, payment, raw):
        """The provider payment a request produced, when the provider's record leaves no doubt.

        For a request whose answer could not be read. A record on the invoice qualifies when it
        has the reserved amount and currency, was not known before the request and is not linked
        to another operation. Exactly one must qualify; otherwise the officer supplies the ID.
        """
        requested = operation.created_at.replace(tzinfo=None)
        found = set()
        for record in payment_records(raw):
            observed = normalize_payment(record)
            if (
                observed["amount_cents"] != payment.amount_cents
                or record.get("currency", payment.currency) != payment.currency
            ):
                continue
            known = db.scalar(select(Payment).where(Payment.external_id == observed["external_id"]))
            if known is not None and (
                known.invoice_id != payment.invoice_id
                or known.operation_id not in (None, operation.id)
                or known.created_at.replace(tzinfo=None) < requested
            ):
                continue
            found.add(observed["external_id"])
        return found.pop() if len(found) == 1 else None

    def settle_observed_payments(self):
        """Worker step: settle unknown Jinius payments from the provider's own record. Never sends.

        Jinius is read only for an operation that synchronization has already saved a possible
        payment for, so a request with no trace at the provider costs nothing and stays locked.
        """
        with self.sessions() as db:
            waiting = db.execute(
                select(Operation, Payment)
                .join(Payment, Payment.operation_id == Operation.id)
                .join(Invoice, Invoice.pending_operation_id == Operation.id)
                .where(Operation.action == "pay", Operation.status == "unknown")
            ).all()
            ready = [
                operation.id
                for operation, payment in waiting
                if operation.request.get("payment_executor", "jinius") == "jinius"
                and (
                    payment.external_id
                    or db.scalar(
                        select(Payment.id)
                        .where(
                            Payment.invoice_id == payment.invoice_id,
                            Payment.operation_id.is_(None),
                            Payment.external_id.is_not(None),
                            Payment.amount_cents == payment.amount_cents,
                            Payment.created_at >= operation.created_at,
                        )
                        .limit(1)
                    )
                )
            ]
        settled = 0
        for operation_id in ready:
            try:
                settled += self.reconcile(operation_id)["status"] != "unknown"
            except (DomainError, UpstreamError):
                continue  # Still ambiguous: the lock stays and the officer decides.
        return settled

    def _finish_decision(self, operation_id, raw):
        with self.sessions() as db:
            operation = db.get(Operation, operation_id)
            invoice = require_invoice(db, operation.invoice_id)
            data = normalize_invoice(raw)
            if invoice.version != operation.request["version"]:
                return False
            expected_status = "Approved" if operation.action == "approve" else "Rejected"
            if data["source_status"] != expected_status:
                return False
            if data["source_fingerprint"] != invoice.source_fingerprint:
                invoice.source_conflict = True
                db.commit()
                return False
            invoice.raw, invoice.source_status = data["raw"], data["source_status"]
            invoice.pending_operation_id = None
            invoice.revision += 1
            if operation.action == "approve":
                invoice.state = "approved"
                invoice.approved_cents = operation.request["amount_cents"]
                invoice.decision_note = operation.request["note"]
            else:
                invoice.state = "rejected"
                invoice.decision_note = operation.request["rejection_reason"]
            operation.status, operation.error, operation.response = "succeeded", None, raw
            if operation.action == "approve":
                record_approval(db, operation)
                record_completed_payments(db, invoice.id)
            add_event(
                db,
                invoice.id,
                invoice.state,
                operation.actor,
                operation_id=operation.id,
                amount=money(invoice.approved_cents),
                note=invoice.decision_note,
                version=invoice.version,
            )
            db.commit()
            return True

    def _fail(self, operation_id, ambiguous, message):
        with self.sessions() as db:
            operation = db.get(Operation, operation_id)
            bank = db.get(BocPayment, operation_id)
            if bank:
                # Once a bank instruction is identified, a failed read cannot
                # turn it into a definite rejection or release its reservation.
                ambiguous = ambiguous or bool(bank.bank_payment_id) or bank.execute_started
                claimed = db.execute(
                    update(Payment)
                    .where(
                        Payment.id == bank.payment_id,
                        Payment.status != "completed",
                    )
                    .values(status="unknown" if ambiguous else "rejected")
                    .execution_options(synchronize_session=False)
                )
                if claimed.rowcount != 1:
                    return
                bank.stage = "unknown" if ambiguous else "rejected"
                operation.response = {"bank_stage": bank.stage}
            operation.status, operation.error = ("unknown" if ambiguous else "failed"), message
            if not ambiguous and operation.action == "create":
                operation.resource_key = None
            if operation.invoice_id:
                invoice = require_invoice(db, operation.invoice_id)
                if not ambiguous:
                    invoice.pending_operation_id = None
                invoice.revision += 1
                payment = db.scalar(select(Payment).where(Payment.operation_id == operation.id))
                if payment and payment.status != "completed":
                    payment.status = "unknown" if ambiguous else "rejected"
                add_event(
                    db,
                    invoice.id,
                    "operation_unknown" if ambiguous else "operation_failed",
                    "system",
                    operation_id=operation.id,
                    action=operation.action,
                )
            db.commit()

    def reconcile(self, operation_id, external_payment_id=None, external_invoice_id=None):
        with self.sessions() as db:
            operation = db.get(Operation, operation_id)
            if operation is None:
                raise DomainError("operation_not_found", "Operation not found", 404)
            if (
                operation.action == "pay"
                and operation.request.get("payment_executor", "jinius") == "boc"
            ):
                if self.boc is None:
                    require_jinius_executor("boc")
                return self.boc.reconcile(operation_id, external_payment_id)
            if operation.status in {"succeeded", "failed"}:
                return operation_view(operation)
            if operation.status == "sending" and operation.created_at.replace(
                tzinfo=now().tzinfo
            ) > now() - timedelta(minutes=2):
                raise DomainError("operation_running", "The provider request may still be running")
            if operation.action == "create":
                if not external_invoice_id:
                    raise DomainError(
                        "invoice_id_required",
                        "Find the actual invoice ID in Jinius before any new creation",
                    )
                external_id, action = external_invoice_id, "create"
                expected = normalize_invoice(
                    {**operation.request["payload"], "id": "validation-only"}
                )
            else:
                invoice = require_invoice(db, operation.invoice_id)
                external_id, action = invoice.external_id, operation.action
                if action == "pay":
                    require_jinius_executor(operation.request.get("payment_executor", "jinius"))
        if action == "create":
            raw = self.jinius.get_invoice(external_id, "contractor")
            actual = normalize_invoice(raw)
            if actual["source_fingerprint"] != expected["source_fingerprint"]:
                raise DomainError(
                    "invoice_not_confirmed",
                    "Provider document does not match the requested invoice",
                )
            with self.sessions() as db:
                operation = db.get(Operation, operation_id)
                invoice = ingest_invoice(db, raw)
                operation.invoice_id, operation.status, operation.error = (
                    invoice.id,
                    "succeeded",
                    None,
                )
                add_event(
                    db, invoice.id, "creation_reconciled", "officer", operation_id=operation.id
                )
                db.commit()
                return operation_view(operation)
        raw = self.jinius.get_invoice(external_id)
        if action != "pay":
            if not self._finish_decision(operation_id, raw):
                raise DomainError("outcome_unresolved", "Jinius has not confirmed this decision")
        else:
            with self.sessions() as db:
                operation = db.get(Operation, operation_id)
                payment = db.scalar(select(Payment).where(Payment.operation_id == operation.id))
                match_id = (
                    payment.external_id
                    or external_payment_id
                    or self._observed_payment_id(db, operation, payment, raw)
                )
                if not match_id:
                    raise DomainError(
                        "payment_id_required",
                        "Find the actual payment ID in Jinius and supply it; do not retry",
                    )
                matches = [
                    normalize_payment(p)
                    for p in payment_records(raw)
                    if str(p.get("id") or p.get("paymentId")) == match_id
                ]
                if len(matches) != 1 or matches[0]["amount_cents"] != payment.amount_cents:
                    raise DomainError(
                        "payment_not_confirmed", "No matching payment ID and amount on this invoice"
                    )
                observed = matches[0]
                if observed["raw"].get("currency", payment.currency) != payment.currency:
                    raise DomainError(
                        "payment_currency_mismatch",
                        "Provider payment currency does not match the reserved payment",
                        502,
                    )
                imported = db.scalar(select(Payment).where(Payment.external_id == match_id))
                if imported and imported.id != payment.id:
                    if (
                        imported.invoice_id != payment.invoice_id
                        or imported.operation_id is not None
                    ):
                        raise DomainError(
                            "payment_already_linked",
                            "This payment is already linked to another operation",
                        )
                    db.delete(payment)
                    db.flush()
                    imported.operation_id = operation.id
                    payment = imported
                payment.external_id = match_id
                if payment.status != "completed":
                    payment.status = observed["status"]
                payment.reference, payment.raw = observed["reference"], observed["raw"]
                invoice = require_invoice(db, operation.invoice_id)
                if payment.status != "unknown":
                    operation.status = "failed" if payment.status == "rejected" else "succeeded"
                    operation.error, invoice.pending_operation_id = None, None
                invoice.revision += 1
                add_event(
                    db,
                    invoice.id,
                    "operation_reconciled",
                    "officer",
                    operation_id=operation.id,
                    payment_id=payment.id,
                    status=payment.status,
                )
                if self.financing:
                    self.financing.record_repayment(db, payment, operation)
                record_completed_payments(db, invoice.id)
                db.commit()
            self.refresh(invoice.id)
        with self.sessions() as db:
            return operation_view(db.get(Operation, operation_id))
