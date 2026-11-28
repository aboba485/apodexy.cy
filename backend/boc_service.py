"""Durable PSD2 consent and payment orchestration; Jinius never sends this money."""

import hashlib
import json
import secrets
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from urllib.parse import parse_qs, urlsplit

from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError

from .errors import DomainError, UpstreamError
from .models import (
    BocConnection,
    BocConsent,
    BocPayment,
    JiniusPaymentObservation,
    Operation,
    Payment,
    now,
)
from .normalization import cents, fingerprint, money, normalize_payment, payment_records
from .publication import record_completed_payments
from .repository import add_event, check_payment_limits, require_invoice
from .views import operation_view


def plain(value):
    # Decimal amounts remain exact in persisted JSON; OAuth tokens are never stored.
    return json.loads(json.dumps(value, default=str))


def utc(value):
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value


class BocService:
    def __init__(self, sessions, settings, client, jinius):
        self.sessions, self.settings, self.client, self.jinius = sessions, settings, client, jinius

    @property
    def identity(self):
        scope = {
            "client": self.settings.boc_client_id.get_secret_value(),
            "url": self.settings.boc_base_url,
            "redirect": self.settings.boc_redirect_uri,
        }
        if self.settings.boc_connection_profile:
            scope["profile"] = self.settings.boc_connection_profile
        return fingerprint(scope)

    def enabled(self):
        if self.client is None or self.settings.boc_mode != "sandbox":
            raise DomainError("boc_disabled", "Configure the BoC sandbox client first", 503)

    def connection(self):
        with self.sessions() as db:
            connection = db.get(BocConnection, self.identity)
            operation = db.get(Operation, connection.operation_id) if connection else None
            metadata = (
                operation.response if operation and isinstance(operation.response, dict) else {}
            )
            return {
                "mode": self.settings.boc_mode,
                "api_family": "psd2",
                "connection_id": self.identity,
                "subscription_id": connection.subscription_id if connection else None,
                "status": connection.status if connection else "disconnected",
                "bank_status": connection.data.get("status") if connection else None,
                "oauth_error": metadata.get("oauth_error"),
                "profile": self.settings.boc_connection_profile or "default",
                "selected_accounts": (connection.data.get("selectedAccounts") or [])
                if connection
                else [],
                "redirect_uri": self.settings.boc_redirect_uri,
                "jinius_external_settlement": "not_supported",
            }

    def create_subscription(self, request, key):
        self.enabled()
        data = request.model_dump(mode="json")
        digest = fingerprint(
            {"action": "boc_subscription", "connection": self.identity, "data": data}
        )
        with self.sessions() as db:
            previous = db.scalar(
                select(Operation).where(Operation.actor == "officer", Operation.key == key)
            )
            if previous:
                if previous.request_hash != digest:
                    raise DomainError("idempotency_conflict", "Key used for a different request")
                return self.connection()
            existing = db.get(BocConnection, self.identity)
            if existing and not (existing.status == "failed" and not existing.subscription_id):
                # Never duplicate an unconfirmed subscription creation, even under a new key.
                return self.connection()
            self._check_other_pending_payments(db)
            operation = Operation(
                actor="officer",
                key=key,
                action="boc_subscription",
                request_hash=digest,
                request=data,
                resource_key=fingerprint({"kind": "boc_connection", "identity": self.identity}),
            )
            db.add(operation)
            try:
                db.flush()
                if existing:
                    existing.operation_id, existing.status = operation.id, "creating"
                else:
                    db.add(
                        BocConnection(
                            id=self.identity, operation_id=operation.id, status="creating"
                        )
                    )
                db.commit()
            except IntegrityError:
                db.rollback()
                raise DomainError("boc_connection_busy", "Reload the existing connection") from None
            operation_id = operation.id
        try:
            raw = self.client.create_subscription(
                {
                    "accounts": {
                        "transactionHistory": True,
                        "balance": True,
                        "details": True,
                        "checkFundsAvailability": True,
                    },
                    "payments": {
                        "limit": request.payment_limit,
                        "currency": "EUR",
                        "amount": request.payment_amount,
                    },
                }
            )
            subscription_id = raw.get("subscriptionId") or raw.get("SubscriptionId")
            if not isinstance(subscription_id, str) or not subscription_id:
                raise UpstreamError("BoC did not identify the created subscription", ambiguous=True)
            with self.sessions() as db:
                connection = db.get(BocConnection, self.identity)
                connection.subscription_id, connection.status, connection.data = (
                    subscription_id,
                    "awaiting_authorization",
                    plain(raw),
                )
                operation = db.get(Operation, operation_id)
                operation.status = "succeeded"
                db.commit()
        except UpstreamError as error:
            with self.sessions() as db:
                db.get(BocConnection, self.identity).status = (
                    "unknown" if error.ambiguous else "failed"
                )
                operation = db.get(Operation, operation_id)
                operation.status, operation.error = (
                    "unknown" if error.ambiguous else "failed",
                    str(error),
                )
                if not error.ambiguous:
                    operation.resource_key = None
                db.commit()
            raise
        return self.connection()

    def _check_other_pending_payments(self, db):
        if db.scalar(
            select(BocPayment.operation_id)
            .join(Payment, Payment.id == BocPayment.payment_id)
            .where(
                BocPayment.connection_id != self.identity,
                Payment.status.in_(["sending", "submitted", "pending", "unknown"]),
            )
            .limit(1)
        ):
            raise DomainError(
                "boc_pending_payments",
                "Restore the original connection profile and reconcile its payments before creating another connection",
            )

    def attach_subscription(self, subscription_id, key):
        """Restore existing bank consent using TPP-authenticated reads, never a synthetic grant."""
        self.enabled()
        data = {"subscription_id": subscription_id}
        digest = fingerprint(
            {"action": "boc_attach_subscription", "connection": self.identity, "data": data}
        )
        with self.sessions() as db:
            previous = db.scalar(
                select(Operation).where(Operation.actor == "officer", Operation.key == key)
            )
            if previous:
                if previous.request_hash != digest:
                    raise DomainError("idempotency_conflict", "Key used for a different request")
                return self.connection()
            self._check_attach_target(db, subscription_id)
        raw = self.client.get_subscription(subscription_id)
        selected = raw.get("selectedAccounts")
        if raw.get("status") != "ACTV":
            raise DomainError("boc_subscription_not_active", "The bank must confirm ACTV consent")
        if (
            not isinstance(selected, list)
            or not selected
            or any(
                not isinstance(a, dict)
                or not isinstance(a.get("accountId"), str)
                or not a["accountId"]
                for a in selected
            )
        ):
            raise UpstreamError("BoC did not identify the consented accounts")
        expiration = raw.get("expirationDate") or raw.get("duration", {}).get("endDate")
        try:
            expired = datetime.strptime(expiration, "%d/%m/%Y").date() < now().date()
        except (TypeError, ValueError):
            raise DomainError(
                "boc_invalid_expiration", "Bank consent expiration is not understood"
            ) from None
        if expired:
            raise DomainError("boc_consent_expired", "Renew the expired bank consent")
        accounts = self.client.accounts(subscription_id)
        allowed = {a["accountId"] for a in selected}
        if not accounts or any(
            not isinstance(a, dict) or a.get("accountId") not in allowed for a in accounts
        ):
            raise UpstreamError("BoC accounts do not match the consented account list")
        with self.sessions() as db:
            self._check_attach_target(db, subscription_id)
            operation = Operation(
                actor="officer",
                key=key,
                action="boc_attach_subscription",
                request_hash=digest,
                request=data,
                status="succeeded",
                response={"source": "existing_bank_consent", "subscription_id": subscription_id},
                resource_key=fingerprint({"kind": "boc_connection", "identity": self.identity}),
            )
            db.add(operation)
            try:
                db.flush()
                db.add(
                    BocConnection(
                        id=self.identity,
                        operation_id=operation.id,
                        subscription_id=subscription_id,
                        status="active",
                        data=plain(raw),
                    )
                )
                db.commit()
            except IntegrityError:
                db.rollback()
                raise DomainError("boc_connection_busy", "Reload the existing connection") from None
        return self.connection()

    def _check_attach_target(self, db, subscription_id):
        self._check_other_pending_payments(db)
        if db.get(BocConnection, self.identity):
            raise DomainError(
                "boc_connection_exists",
                "This profile already has a connection; preserve its history and use a fresh profile",
            )
        if db.scalar(
            select(BocConnection.id).where(BocConnection.subscription_id == subscription_id)
        ):
            raise DomainError(
                "boc_subscription_already_attached",
                "Restore the original profile for this subscription",
            )

    def refresh_connection(self):
        """Recover a lost activation response using bank reads, never another PATCH."""
        self.enabled()
        with self.sessions() as db:
            connection = db.get(BocConnection, self.identity)
            if not connection or not connection.subscription_id:
                raise DomainError("boc_subscription_required", "Create a subscription first")
            subscription_id = connection.subscription_id
        raw = self.client.get_subscription(subscription_id)
        if raw.get("status") == "ACTV" and not raw.get("selectedAccounts"):
            raise UpstreamError("Bank did not identify the consented accounts")
        with self.sessions() as db:
            connection = db.get(BocConnection, self.identity)
            connection.data = plain(raw)
            connection.status = (
                "active" if raw.get("status") == "ACTV" else "awaiting_authorization"
            )
            db.commit()
        return self.connection()

    def authorize(self, purpose, operation_id=None):
        self.enabled()
        with self.sessions() as db:
            connection = db.get(BocConnection, self.identity)
            if not connection or not connection.subscription_id:
                raise DomainError("boc_subscription_required", "Create a subscription first")
            if purpose == "subscription":
                if connection.status == "active":
                    raise DomainError("boc_already_active", "Subscription is already active")
                setup = db.get(Operation, connection.operation_id)
                if (
                    connection.data.get("status") == "INPROGRESS"
                    and isinstance(setup.response, dict)
                    and setup.response.get("oauth_error") == "badstate"
                ):
                    raise DomainError(
                        "boc_subscription_restart_required",
                        "The bank returned badstate after saving consent. Use a fresh connection profile and subscription; do not repeat authorize on this INPROGRESS subscription",
                    )
                resource_id = connection.subscription_id
            else:
                bank = db.get(BocPayment, operation_id)
                if not bank or bank.connection_id != self.identity or not bank.bank_payment_id:
                    raise DomainError(
                        "boc_payment_not_found", "No BoC payment for this operation", 404
                    )
                if bank.stage != "awaiting_authorization":
                    raise DomainError(
                        "boc_payment_not_authorizable",
                        "Reconcile this payment; do not execute it again",
                    )
                resource_id = bank.bank_payment_id
            # Invalidate earlier browser attempts for this exact resource, never other payments.
            db.execute(
                update(BocConsent)
                .where(
                    BocConsent.connection_id == self.identity,
                    BocConsent.purpose == purpose,
                    BocConsent.resource_id == resource_id,
                    BocConsent.status == "pending",
                )
                .values(status="superseded")
            )
            state = secrets.token_urlsafe(32)
            consent = BocConsent(
                connection_id=self.identity,
                operation_id=operation_id,
                purpose=purpose,
                resource_id=resource_id,
                state_hash=hashlib.sha256(state.encode()).hexdigest(),
                expires_at=now() + timedelta(minutes=10),
            )
            db.add(consent)
            db.commit()
            return {
                "consent_id": consent.id,
                "authorization_url": self.client.authorization_url(purpose, resource_id, state),
                "expires_at": utc(consent.expires_at).isoformat(),
            }

    def complete_redirect(self, redirect_url):
        supplied, expected = urlsplit(redirect_url), urlsplit(self.settings.boc_redirect_uri)
        if (supplied.scheme, supplied.netloc, supplied.path) != (
            expected.scheme,
            expected.netloc,
            expected.path,
        ) or supplied.fragment:
            raise DomainError(
                "boc_redirect_mismatch", "Paste the exact registered redirect URL", 422
            )
        values = parse_qs(supplied.query)
        if any(len(values.get(key, [])) > 1 for key in ("state", "code", "error")):
            raise DomainError("boc_invalid_callback", "Duplicate OAuth parameters", 422)
        return self.complete(
            values.get("state", [""])[0],
            values.get("code", [None])[0],
            values.get("error", [None])[0],
        )

    def complete(self, state, code=None, error=None):
        self.enabled()
        digest = hashlib.sha256(state.encode()).hexdigest()
        with self.sessions() as db:
            consent = db.scalar(select(BocConsent).where(BocConsent.state_hash == digest))
            if not consent or consent.connection_id != self.identity:
                raise DomainError("boc_invalid_state", "Unknown OAuth state", 400)
            if consent.status == "consumed":
                return {
                    "status": "consumed",
                    "purpose": consent.purpose,
                    "operation_id": consent.operation_id,
                }
            if utc(consent.expires_at) <= now() or consent.status != "pending":
                raise DomainError(
                    "boc_consent_not_pending", "This consent expired or was already used"
                )
            claimed = db.execute(
                update(BocConsent)
                .where(
                    BocConsent.id == consent.id,
                    BocConsent.status == "pending",
                    BocConsent.expires_at > now(),
                )
                .values(status="exchanging")
                .execution_options(synchronize_session=False)
            )
            if claimed.rowcount != 1:
                raise DomainError("boc_consent_busy", "This consent is being processed")
            if error or not code:
                db.get(BocConsent, consent.id).status = "failed"
                if consent.purpose == "subscription":
                    connection = db.get(BocConnection, self.identity)
                    setup = db.get(Operation, connection.operation_id)
                    setup.response = {
                        **(setup.response if isinstance(setup.response, dict) else {}),
                        "oauth_error": "badstate"
                        if error == "badstate"
                        else "authorization_failed",
                    }
                db.commit()
                raise DomainError(
                    "boc_oauth_badstate" if error == "badstate" else "boc_authorization_failed",
                    "Bank returned badstate without a code. Refresh subscription status; INPROGRESS does not mean ACTV. A fresh setup needs a new subscription and uninterrupted browser session"
                    if error == "badstate"
                    else "Bank did not provide an authorization code; start a fresh consent",
                    400,
                )
            consent_id, purpose, operation_id = consent.id, consent.purpose, consent.operation_id
            resource_id = consent.resource_id
            db.commit()  # single-use claim BEFORE exchanging the one-time code
        try:
            token, _lifetime = self.client.token(code)
            if purpose == "subscription":
                # The supplied collection uses the app token for GET and the
                # one-use user grant only for PATCH activation.
                selected = self.client.get_subscription(resource_id)
                activated = (
                    selected
                    if selected.get("status") == "ACTV"
                    else self.client.activate_subscription(resource_id, selected, token)
                )
                if activated.get("status") != "ACTV" or not activated.get("selectedAccounts"):
                    raise UpstreamError(
                        "BoC has not confirmed an active subscription", ambiguous=True
                    )
                with self.sessions() as db:
                    connection = db.get(BocConnection, self.identity)
                    connection.status, connection.data = "active", plain(activated)
                    db.commit()
            else:
                self._execute(operation_id, token)
            with self.sessions() as db:
                db.get(BocConsent, consent_id).status = "consumed"
                db.commit()
            return {"status": "consumed", "purpose": purpose, "operation_id": operation_id}
        except Exception:
            with self.sessions() as db:
                db.get(BocConsent, consent_id).status = "unknown"
                if purpose == "subscription":
                    db.get(BocConnection, self.identity).status = "unknown"
                db.commit()
            raise

    def active_connection(self, db):
        self.enabled()
        connection = db.get(BocConnection, self.identity)
        if not connection or connection.status != "active":
            raise DomainError(
                "boc_consent_required", "Authorize and activate the BoC subscription first"
            )
        expiration = connection.data.get("expirationDate") or connection.data.get(
            "duration", {}
        ).get("endDate")
        if expiration:
            try:
                if datetime.strptime(expiration, "%d/%m/%Y").date() < now().date():
                    raise DomainError("boc_consent_expired", "Renew the expired bank consent")
            except ValueError:
                raise DomainError(
                    "boc_invalid_expiration", "Bank consent expiration is not understood"
                ) from None
        return connection

    def accounts(self):
        with self.sessions() as db:
            connection = self.active_connection(db)
            subscription_id = connection.subscription_id
            selected = {a["accountId"] for a in connection.data.get("selectedAccounts", [])}
        accounts = self.client.accounts(subscription_id)
        if any(a.get("accountId") not in selected for a in accounts):
            raise UpstreamError("BoC accounts do not match the consented account list")
        return accounts

    def account_data(self, account_id, kind, query=""):
        with self.sessions() as db:
            connection = self.active_connection(db)
            if account_id not in {
                a["accountId"] for a in connection.data.get("selectedAccounts", [])
            }:
                raise DomainError(
                    "boc_account_not_consented", "Account was not selected in consent", 403
                )
        return self.client.account_data(connection.subscription_id, account_id, kind, query)

    def preflight(self, db, invoice, amount):
        connection = self.active_connection(db)
        if invoice.currency != "EUR":
            raise DomainError(
                "boc_unsupported_currency", "This integration currently supports EUR only", 422
            )
        if (
            not all(
                (
                    self.settings.boc_debtor_account_id,
                    self.settings.boc_creditor_account_id,
                    self.settings.boc_creditor_bank_id,
                )
            )
            or self.settings.boc_beneficiary_tin != invoice.contractor_key
        ):
            raise DomainError(
                "boc_account_mapping_required",
                "Configure the payer account and an explicit bank-account mapping for this contractor",
                422,
            )
        selected = {a["accountId"] for a in connection.data.get("selectedAccounts", [])}
        if self.settings.boc_debtor_account_id not in selected:
            raise DomainError(
                "boc_account_not_consented", "Payer account is outside the consent", 403
            )
        permissions = connection.data.get("payments", {})
        if (
            permissions.get("currency") != invoice.currency
            or cents(permissions.get("amount", "0")) < amount
        ):
            raise DomainError(
                "boc_payment_permission",
                "Payment exceeds the bank-consented currency or amount",
                403,
            )
        # Confirm the current bank subscription, not just a cached local flag.
        current = self.client.get_subscription(connection.subscription_id)
        if current.get("status") != "ACTV" or self.settings.boc_debtor_account_id not in {
            a["accountId"] for a in current.get("selectedAccounts", [])
        }:
            raise DomainError("boc_consent_required", "Bank no longer confirms the account consent")
        current_permissions = current.get("payments", {})
        if (
            current_permissions.get("currency") != invoice.currency
            or cents(current_permissions.get("amount", "0")) < amount
        ):
            raise DomainError(
                "boc_payment_permission", "Current bank payment permission is insufficient", 403
            )
        accounts = self.client.accounts(connection.subscription_id)
        debtor = [a for a in accounts if a.get("accountId") == self.settings.boc_debtor_account_id]
        if len(debtor) != 1 or debtor[0].get("currency") != invoice.currency:
            raise DomainError(
                "boc_account_currency", "Payer account must be a consented EUR account", 422
            )
        return connection.id

    def prepare(self, db, operation, payment, connection_id):
        db.add(
            BocPayment(
                operation_id=operation.id,
                payment_id=payment.id,
                connection_id=connection_id,
                instruction={
                    "debtor": {"bankId": "", "accountId": self.settings.boc_debtor_account_id},
                    "creditor": {
                        "bankId": self.settings.boc_creditor_bank_id,
                        "accountId": self.settings.boc_creditor_account_id,
                    },
                    "transactionAmount": {
                        "amount": money(payment.amount_cents),
                        "currency": payment.currency,
                    },
                    "endToEndId": "APOD" + operation.id.replace("-", "")[:30],
                    "paymentDetails": "Apodeixi " + operation.id,
                },
            )
        )

    def _stage(self, operation_id, stage):
        with self.sessions() as db:
            bank = db.get(BocPayment, operation_id)
            if not bank or bank.connection_id != self.identity:
                raise DomainError(
                    "boc_executor_mismatch", "Payment belongs to another BoC configuration"
                )
            bank.stage = stage
            operation = db.get(Operation, operation_id)
            operation.response = {"bank_stage": stage}
            db.commit()

    def initiate(self, operation_id):
        with self.sessions() as db:
            bank = db.get(BocPayment, operation_id)
            connection = self.active_connection(db)
            instruction = plain(bank.instruction)
            if bank.stage != "prepared" or bank.connection_id != self.identity:
                raise DomainError(
                    "boc_payment_already_started", "Reconcile the existing bank instruction"
                )
            instruction["transactionAmount"]["amount"] = Decimal(
                instruction["transactionAmount"]["amount"]
            )
        self._stage(operation_id, "signing")
        signed = self.client.sign(instruction)
        self._stage(operation_id, "initiating")
        receipt = self.client.initiate(connection.subscription_id, signed, operation_id)
        try:
            bank_id = receipt["payment"]["paymentId"]
            if not isinstance(bank_id, str) or not bank_id:
                raise ValueError()
        except (KeyError, TypeError, ValueError):
            raise UpstreamError(
                "BoC did not identify the initiated payment", ambiguous=True
            ) from None
        with self.sessions() as db:
            bank = db.get(BocPayment, operation_id)
            bank.bank_payment_id = bank_id
            bank.stage = (
                "awaiting_authorization" if receipt.get("authCodeNeeded") is True else "pending"
            )
            payment = db.get(Payment, bank.payment_id)
            payment.status = "pending"
            operation = db.get(Operation, operation_id)
            operation.status, operation.error, operation.response = (
                "succeeded",
                None,
                {"bank_stage": bank.stage},
            )
            add_event(
                db, payment.invoice_id, "boc_payment_initiated", "boc", operation_id=operation_id
            )
            db.commit()
        if receipt.get("authCodeNeeded") is not True:
            # Never auto-execute an undocumented no-SCA case; read bank evidence instead.
            self.reconcile(operation_id)

    def _execute(self, operation_id, token):
        with self.sessions() as db:
            bank = db.get(BocPayment, operation_id)
            if (
                not bank
                or bank.connection_id != self.identity
                or bank.stage != "awaiting_authorization"
            ):
                raise DomainError(
                    "boc_payment_already_started",
                    "Reconcile this payment; execution is never retried",
                )
            connection = self.active_connection(db)
            claimed = db.execute(
                update(BocPayment)
                .where(
                    BocPayment.operation_id == operation_id,
                    BocPayment.stage == "awaiting_authorization",
                    BocPayment.execute_started.is_(False),
                )
                .values(stage="executing", execute_started=True)
            )
            if claimed.rowcount != 1:
                raise DomainError(
                    "boc_payment_already_started", "Execution was already attempted; reconcile"
                )
            db.get(Operation, operation_id).response = {"bank_stage": "executing"}
            db.commit()  # durable single-execute claim before the money-moving request
        try:
            self.client.execute(
                connection.subscription_id, bank.bank_payment_id, token, operation_id
            )
            return self.reconcile(operation_id)
        except Exception:
            self.mark_unknown(operation_id)
            raise

    def mark_unknown(self, operation_id):
        with self.sessions() as db:
            bank = db.get(BocPayment, operation_id)
            payment = db.get(Payment, bank.payment_id)
            claimed = db.execute(
                update(Payment)
                .where(
                    Payment.id == payment.id,
                    Payment.status != "completed",
                )
                .values(status="unknown")
                .execution_options(synchronize_session=False)
            )
            if claimed.rowcount != 1:
                return
            bank.stage = "unknown"
            operation = db.get(Operation, operation_id)
            operation.status, operation.error = (
                "unknown",
                "BoC outcome requires reconciliation; no automatic resend",
            )
            operation.response = {"bank_stage": "unknown"}
            db.commit()

    def reconcile(self, operation_id, external_payment_id=None):
        with self.sessions() as db:
            bank = db.get(BocPayment, operation_id)
            if not bank or bank.connection_id != self.identity:
                raise DomainError(
                    "boc_executor_mismatch", "Payment belongs to another BoC configuration"
                )
            if bank.stage == "completed":
                return operation_view(db.get(Operation, operation_id))
            match_id = bank.bank_payment_id or external_payment_id
            if not match_id:
                raise DomainError(
                    "boc_payment_id_required",
                    "Find the original bank instruction ID; never initiate again",
                )
            connection = db.get(BocConnection, bank.connection_id)
            instruction = bank.instruction
        raw = self.client.payment(connection.subscription_id, match_id)
        try:
            if (
                raw["paymentId"] != match_id
                or cents(raw["transactionAmount"]["amount"])
                != cents(instruction["transactionAmount"]["amount"])
                or raw["transactionAmount"]["currency"]
                != instruction["transactionAmount"]["currency"]
                or raw["debtor"]["accountId"] != instruction["debtor"]["accountId"]
                or any(
                    raw["creditor"][k] != instruction["creditor"][k]
                    for k in ("accountId", "bankId")
                )
                or raw.get("endToEndId", instruction["endToEndId"]) != instruction["endToEndId"]
                or (not bank.bank_payment_id and raw.get("endToEndId") != instruction["endToEndId"])
            ):
                raise ValueError()
            completed = raw["status"]["code"] == "CPLT"
        except (KeyError, TypeError, ValueError, DomainError):
            self.mark_unknown(operation_id)
            raise DomainError(
                "boc_payment_not_confirmed", "Bank details do not match the approved transfer", 502
            ) from None
        with self.sessions() as db:
            bank = db.get(BocPayment, operation_id)
            payment = db.get(Payment, bank.payment_id)
            operation = db.get(Operation, operation_id)
            target_status = (
                "completed"
                if completed
                else ("pending" if bank.stage == "awaiting_authorization" else "unknown")
            )
            reference = (
                str(raw["status"]["refNumber"])
                if raw["status"].get("refNumber") is not None
                else None
            )
            claimed = db.execute(
                update(Payment)
                .where(
                    Payment.id == payment.id,
                    Payment.status != "completed",
                )
                .values(
                    status=target_status, reference=reference if completed else payment.reference
                )
                .execution_options(synchronize_session=False)
            )
            if claimed.rowcount != 1:
                db.refresh(operation)
                return operation_view(operation)
            db.refresh(payment)
            bank.bank_payment_id = match_id
            invoice = require_invoice(db, payment.invoice_id)
            bank.raw = plain(raw)
            if completed:
                bank.stage, bank.bank_reference = "completed", reference
                operation.status, operation.error = "succeeded", None
                if invoice.pending_operation_id == operation_id:
                    invoice.pending_operation_id = None
                invoice.revision += 1
                check_payment_limits(db, invoice)
                record_completed_payments(db, invoice.id)
                add_event(db, invoice.id, "boc_payment_completed", "boc", operation_id=operation_id)
            elif bank.stage != "awaiting_authorization":
                bank.stage, operation.status = "unknown", "unknown"
                operation.error = "BoC has not confirmed completion; amount remains reserved"
            operation.response = {"bank_stage": bank.stage}
            db.commit()
            return operation_view(operation)

    def reconcile_pending(self):
        if self.client is None:
            return
        with self.sessions() as db:
            ids = list(
                db.scalars(
                    select(BocPayment.operation_id)
                    .where(
                        BocPayment.connection_id == self.identity,
                        BocPayment.bank_payment_id.is_not(None),
                        BocPayment.stage != "completed",
                    )
                    .limit(20)
                )
            )
        for operation_id in ids:
            try:
                self.reconcile(operation_id)
            except (DomainError, UpstreamError):
                continue

    def observations(self, invoice_id):
        with self.sessions() as db:
            require_invoice(db, invoice_id)
            return [
                {
                    "external_id": row.external_id,
                    "amount": money(row.amount_cents),
                    "currency": row.currency,
                    "status": row.status,
                    "linked": row.linked_payment_id is not None,
                }
                for row in db.scalars(
                    select(JiniusPaymentObservation).where(
                        JiniusPaymentObservation.invoice_id == invoice_id
                    )
                )
            ]

    def link_jinius(self, operation_id, external_payment_id):
        with self.sessions() as db:
            bank = db.get(BocPayment, operation_id)
            if not bank or bank.connection_id != self.identity or bank.stage != "completed":
                raise DomainError("boc_payment_not_confirmed", "First confirm the BoC transfer")
            payment = db.get(Payment, bank.payment_id)
            invoice = require_invoice(db, payment.invoice_id)
            external_invoice_id, invoice_id = invoice.external_id, invoice.id
            reference, end_to_end = bank.bank_reference, bank.instruction["endToEndId"]
        raw = self.jinius.get_invoice(external_invoice_id)
        candidates = [
            p
            for p in payment_records(raw)
            if str(p.get("id") or p.get("paymentId")) == external_payment_id
        ]
        if len(candidates) != 1:
            raise DomainError("payment_not_confirmed", "No such Jinius receipt on this invoice")
        receipt = normalize_payment(candidates[0])
        if (
            receipt["amount_cents"] != payment.amount_cents
            or candidates[0].get("currency", payment.currency) != payment.currency
            or receipt["reference"] not in {end_to_end, reference}
            or not receipt["reference"]
        ):
            raise DomainError(
                "payment_not_confirmed",
                "Jinius receipt must match amount, currency and the exact bank reference",
            )
        with self.sessions() as db:
            occupied = db.scalar(select(Payment).where(Payment.external_id == external_payment_id))
            if occupied and occupied.id != payment.id:
                raise DomainError(
                    "payment_already_linked", "Receipt is already accounted for elsewhere"
                )
            payment = db.get(Payment, payment.id)
            if payment.external_id and payment.external_id != external_payment_id:
                raise DomainError(
                    "payment_already_linked", "This transfer already has another Jinius receipt"
                )
            payment.external_id = external_payment_id
            bank = db.get(BocPayment, operation_id)
            sync_status = (
                "confirmed" if receipt["status"] == "completed" else "observed_" + receipt["status"]
            )
            observation = db.get(JiniusPaymentObservation, external_payment_id)
            if observation:
                if observation.invoice_id != invoice_id:
                    raise DomainError(
                        "payment_invoice_mismatch", "Receipt belongs to another invoice"
                    )
                observation.linked_payment_id = payment.id
            if (
                bank.jinius_sync_status == sync_status
                and payment.external_id == external_payment_id
                and (observation is None or observation.linked_payment_id == payment.id)
            ):
                db.commit()
                return {"operation_id": operation_id, "jinius_sync_status": sync_status}
            bank.jinius_sync_status = sync_status
            add_event(
                db,
                invoice_id,
                "jinius_bank_receipt_linked",
                "officer",
                operation_id=operation_id,
                external_payment_id=external_payment_id,
            )
            db.commit()
            return {"operation_id": operation_id, "jinius_sync_status": bank.jinius_sync_status}
