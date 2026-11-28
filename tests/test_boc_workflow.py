from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import timedelta
from decimal import Decimal
from threading import Event
from urllib.parse import parse_qs, urlencode, urlsplit

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import select

from backend.config import Settings
from backend.errors import UpstreamError
from backend.main import create_app
from backend.models import (
    BocConnection,
    BocConsent,
    BocPayment,
    DemoDocument,
    Operation,
    Payment,
    now,
)
from backend.normalization import fingerprint
from backend.worker import run_cycle

from .conftest import CONTRACTOR, OFFICER, SERVICE, approve


class FakeBank:
    def __init__(self):
        self.active = False
        self.calls = []
        self.payments = {}
        self.lose_initiate = False
        self.lose_execute = False
        self.mutate_payment = None

    def close(self):
        pass

    def token(self, code=None):
        self.calls.append(("token", code))
        return "user-token-private" if code else "app-token-private", 3600

    def create_subscription(self, payload):
        self.calls.append(("subscription", deepcopy(payload)))
        return {"subscriptionId": "sub-test", "status": "PENDING"}

    def get_subscription(self, subscription_id, user_token=None):
        assert subscription_id == "sub-test"
        return {
            "subscriptionId": subscription_id,
            "status": "ACTV" if self.active else "INPROGRESS",
            "selectedAccounts": [{"accountId": "test-debtor"}, {"accountId": "test-creditor"}],
            "accounts": {
                "balance": True,
                "details": True,
                "transactionHistory": True,
                "checkFundsAvailability": True,
            },
            "payments": {"amount": "10000.00", "currency": "EUR", "limit": 100},
            "expirationDate": "31/12/2099",
        }

    def activate_subscription(self, subscription_id, consent, user_token):
        assert consent["selectedAccounts"] and user_token == "user-token-private"
        self.active = True
        self.calls.append(("activate", subscription_id))
        return self.get_subscription(subscription_id)

    def authorization_url(self, purpose, resource_id, state):
        return "https://sandbox-apis.bankofcyprus.com/authorize?" + urlencode(
            {"state": state, "purpose": purpose, "resource": resource_id}
        )

    def accounts(self, subscription_id):
        assert self.active
        return [
            {"accountId": "test-debtor", "currency": "EUR"},
            {"accountId": "test-creditor", "currency": "EUR"},
        ]

    def account_data(self, subscription_id, account_id, kind, query=""):
        self.calls.append(("account", account_id, kind, query))
        return [
            {
                "accountId": account_id,
                "currency": "EUR",
                "balances": [{"amount": 10000, "balanceType": "AVAILABLE"}],
            }
        ]

    def sign(self, instruction):
        self.calls.append(("sign", deepcopy(instruction)))
        assert isinstance(instruction["transactionAmount"]["amount"], Decimal)
        return {"signed": deepcopy(instruction)}

    def initiate(self, subscription_id, signed, operation_id):
        self.calls.append(("initiate", operation_id))
        payment_id = "bank-payment-" + str(len(self.payments) + 1)
        self.payments[payment_id] = {
            **deepcopy(signed["signed"]),
            "paymentId": payment_id,
            "status": {"code": "AWAITING_CONSENT", "refNumber": None},
        }
        if self.lose_initiate:
            raise UpstreamError("Initiation response lost", ambiguous=True)
        return {"authCodeNeeded": True, "payment": {"paymentId": payment_id}}

    def execute(self, subscription_id, payment_id, token, operation_id):
        assert token == "user-token-private"
        self.calls.append(("execute", payment_id))
        self.payments[payment_id]["status"] = {"code": "CPLT", "refNumber": "bank-reference-001"}
        if self.lose_execute:
            raise UpstreamError("Execution response lost", ambiguous=True)
        return {"code": "CPLT", "refNumber": "bank-reference-001"}

    def payment(self, subscription_id, payment_id):
        self.calls.append(("read_payment", payment_id))
        result = deepcopy(self.payments[payment_id])
        if self.mutate_payment:
            self.mutate_payment(result)
        return result


@pytest.fixture
def bank_app(tmp_path):
    bank = FakeBank()
    settings = Settings(
        database_url=f"sqlite:///{tmp_path / 'bank.db'}",
        boc_mode="sandbox",
        boc_client_id=SecretStr("fake-client"),
        boc_client_secret=SecretStr("fake-secret"),
        boc_redirect_uri="https://localhost/",
        payment_executor="boc",
        boc_debtor_account_id="test-debtor",
        boc_creditor_account_id="test-creditor",
        boc_creditor_bank_id="TESTBANK",
        boc_beneficiary_tin="17852948P",
        _env_file=None,
    )
    app = create_app(settings, boc=bank)
    with TestClient(app) as client:
        yield app, client, bank


def authorize(client, purpose, operation_id=None):
    body = {"purpose": purpose}
    if operation_id:
        body["operation_id"] = operation_id
    response = client.post("/api/boc/authorize", headers=OFFICER, json=body)
    assert response.status_code == 200, response.text
    return response.json()


def complete(client, grant, code="grant-private"):
    state = parse_qs(urlsplit(grant["authorization_url"]).query)["state"][0]
    url = "https://localhost/?" + urlencode({"state": state, "code": code})
    return client.post("/api/boc/consents/complete", headers=OFFICER, json={"redirect_url": url})


def connect(client):
    response = client.post(
        "/api/boc/subscriptions",
        headers=OFFICER | {"Idempotency-Key": "bank-subscription-001"},
        json={},
    )
    assert response.status_code == 200, response.text
    grant = authorize(client, "subscription")
    response = complete(client, grant)
    assert response.status_code == 200, response.text
    return grant


def approved(app, client):
    run_cycle(app)
    invoice_id = client.get("/api/invoices", headers=OFFICER).json()["items"][0]["id"]
    invoice = client.get(f"/api/invoices/{invoice_id}", headers=OFFICER).json()
    approve(client, invoice)
    return invoice


def initiate(client, invoice, key="boc-pay-001"):
    return client.post(
        f"/api/invoices/{invoice['id']}/pay",
        headers=OFFICER | {"Idempotency-Key": key},
        json={"version": invoice["version"]},
    )


def test_full_boc_flow_keeps_jinius_and_bank_states_separate(bank_app, monkeypatch):
    app, client, bank = bank_app
    grant = connect(client)
    assert complete(client, grant).status_code == 200  # no repeated code exchange
    assert len([c for c in bank.calls if c[0] == "activate"]) == 1
    assert (
        client.get("/api/boc/accounts", headers=OFFICER).json()["items"][0]["accountId"]
        == "test-debtor"
    )
    invoice = approved(app, client)
    monkeypatch.setattr(
        app.state.jinius, "pay", lambda *_: pytest.fail("BoC route must never call Jinius pay")
    )
    started = initiate(client, invoice)
    assert started.status_code == 200, started.text
    operation = started.json()
    assert operation["bank_stage"] == "awaiting_authorization"
    view = client.get(f"/api/invoices/{invoice['id']}", headers=CONTRACTOR).json()
    assert view["paid_amount"] == "0.00" and view["reserved_amount"] == "680.00"
    assert view["payments"][0]["executor"] == "boc"
    assert client.get("/api/public/invoices").json()["total"] == 0
    grant = authorize(client, "payment", operation["id"])
    assert complete(client, grant).status_code == 200
    assert complete(client, grant).status_code == 200
    assert initiate(client, invoice).json()["id"] == operation["id"]
    assert len([c for c in bank.calls if c[0] == "initiate"]) == 1
    assert len([c for c in bank.calls if c[0] == "execute"]) == 1
    view = client.get(f"/api/invoices/{invoice['id']}", headers=CONTRACTOR).json()
    assert view["paid_amount"] == "680.00" and view["outstanding_amount"] == "170.00"
    assert view["payments"][0]["bank_stage"] == "completed"
    assert view["payments"][0]["jinius_sync_status"] == "not_supported"
    assert view["source_status"] == "Approved"
    assert client.get("/api/public/invoices").json()["items"][0]["paid_amount"] == "680.00"
    with app.state.sessions() as db:
        combined = repr([(r.request, r.response) for r in db.scalars(select(Operation))])
        assert "user-token-private" not in combined and "grant-private" not in combined
        assert len(list(db.scalars(select(Payment)))) == 1


def test_missing_connection_or_mapping_cannot_send_money(bank_app):
    app, client, bank = bank_app
    invoice = approved(app, client)
    response = initiate(client, invoice)
    assert response.json()["error"]["code"] == "boc_consent_required"
    connect(client)
    app.state.settings.boc_creditor_account_id = ""
    response = initiate(client, invoice)
    assert response.json()["error"]["code"] == "boc_account_mapping_required"
    assert not any(c[0] == "initiate" for c in bank.calls)
    with app.state.sessions() as db:
        assert list(db.scalars(select(Payment))) == []


def test_expired_wrong_and_superseded_state_never_exchanges_code(bank_app):
    app, client, bank = bank_app
    client.post(
        "/api/boc/subscriptions",
        headers=OFFICER | {"Idempotency-Key": "bank-subscription-001"},
        json={},
    )
    first, second = authorize(client, "subscription"), authorize(client, "subscription")
    assert complete(client, first).status_code == 409
    state = parse_qs(urlsplit(second["authorization_url"]).query)["state"][0]
    response = client.get(
        "/api/boc/oauth/callback", params={"state": state, "code": "grant-private"}
    )
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.headers["referrer-policy"] == "no-referrer"
    assert (
        client.get(
            "/api/boc/oauth/callback", params={"state": "x" * 43, "code": "private"}
        ).status_code
        == 400
    )
    with app.state.sessions() as db:
        consent = db.get(BocConsent, second["consent_id"])
        assert consent.state_hash != state and consent.status == "consumed"
    assert len([c for c in bank.calls if c[0] == "token"]) == 1


def test_execute_timeout_is_reconciled_without_second_execute(bank_app):
    app, client, bank = bank_app
    connect(client)
    invoice = approved(app, client)
    operation = initiate(client, invoice).json()
    bank.lose_execute = True
    grant = authorize(client, "payment", operation["id"])
    assert complete(client, grant).status_code == 502
    view = client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()
    assert view["paid_amount"] == "0.00" and view["reserved_amount"] == "680.00"
    assert initiate(client, invoice, key="different-route-key").status_code == 409
    run_cycle(app)  # GET bank proof; never executes the transaction again
    view = client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()
    assert view["paid_amount"] == "680.00" and view["pending_operation_id"] is None
    assert len([c for c in bank.calls if c[0] == "execute"]) == 1
    assert complete(client, grant).status_code == 409


@pytest.mark.parametrize("field", ["amount", "currency", "creditor", "debtor", "id"])
def test_bank_proof_must_match_frozen_payment(bank_app, field):
    app, client, bank = bank_app
    connect(client)
    invoice = approved(app, client)
    operation = initiate(client, invoice).json()

    def corrupt(raw):
        if field == "amount":
            raw["transactionAmount"]["amount"] = "681.00"
        elif field == "currency":
            raw["transactionAmount"]["currency"] = "USD"
        elif field == "creditor":
            raw["creditor"]["accountId"] = "someone-else"
        elif field == "debtor":
            raw["debtor"]["accountId"] = "someone-else"
        else:
            raw["paymentId"] = "another-transfer"

    bank.mutate_payment = corrupt
    assert complete(client, authorize(client, "payment", operation["id"])).status_code == 502
    assert client.get("/api/public/invoices").json()["total"] == 0
    assert (
        client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()["paid_amount"]
        == "0.00"
    )


def test_lost_initiation_requires_original_id_and_correlation(bank_app):
    app, client, bank = bank_app
    connect(client)
    invoice = approved(app, client)
    bank.lose_initiate = True
    operation = initiate(client, invoice).json()
    assert operation["status"] == "unknown"
    assert initiate(client, invoice).json()["id"] == operation["id"]
    assert initiate(client, invoice, key="no-new-bank-transfer").status_code == 409
    bank.payments["bank-payment-1"]["status"] = {"code": "CPLT", "refNumber": "reference"}
    response = client.post(
        f"/api/operations/{operation['id']}/reconcile",
        headers=OFFICER,
        json={"external_payment_id": "bank-payment-1"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["bank_stage"] == "completed"
    assert len([c for c in bank.calls if c[0] == "initiate"]) == 1


def test_jinius_duplicate_is_quarantined_then_correlated_without_double_counting(bank_app):
    app, client, bank = bank_app
    connect(client)
    invoice = approved(app, client)
    operation = initiate(client, invoice).json()
    assert complete(client, authorize(client, "payment", operation["id"])).status_code == 200
    with app.state.sessions() as db:
        document = db.get(DemoDocument, invoice["external_id"])
        raw = deepcopy(document.raw)
        raw["payments"] = [
            {
                "id": "jinius-offline-001",
                "paymentAmount": "680.00",
                "status": "Completed",
                "reference": "bank-reference-001",
            }
        ]
        document.raw = raw
        db.commit()
    run_cycle(app)
    view = client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()
    assert view["paid_amount"] == "680.00" and len(view["payments"]) == 1
    assert view["payment_reconciliation_required"] is True
    response = client.post(
        f"/api/boc/payments/{operation['id']}/link-jinius",
        headers=OFFICER,
        json={"external_payment_id": "jinius-offline-001"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["jinius_sync_status"] == "confirmed"
    run_cycle(app)
    view = client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()
    assert view["payment_reconciliation_required"] is False
    assert view["paid_amount"] == "680.00" and len(view["payments"]) == 1
    assert client.get("/api/public/invoices").json()["items"][0]["paid_amount"] == "680.00"


def test_bank_controls_are_officer_only(bank_app):
    _app, client, bank = bank_app
    for headers in (CONTRACTOR, SERVICE, {}):
        for path in (
            "/api/boc/connection",
            "/api/boc/accounts",
            "/api/boc/accounts/test-debtor/balance",
        ):
            assert client.get(path, headers=headers).status_code in {401, 403}
        assert client.post(
            "/api/boc/authorize", headers=headers, json={"purpose": "subscription"}
        ).status_code in {401, 403}
    assert bank.calls == []


def test_expired_consent_and_wrong_redirect_never_exchange_code(bank_app):
    app, client, bank = bank_app
    client.post(
        "/api/boc/subscriptions",
        headers=OFFICER | {"Idempotency-Key": "bank-subscription-001"},
        json={},
    )
    grant = authorize(client, "subscription")
    with app.state.sessions() as db:
        db.get(BocConsent, grant["consent_id"]).expires_at = now() - timedelta(seconds=1)
        db.commit()
    assert complete(client, grant).status_code == 409
    wrong = client.post(
        "/api/boc/consents/complete",
        headers=OFFICER,
        json={"redirect_url": "https://attacker.test/?code=private&state=private"},
    )
    assert wrong.status_code == 422
    assert not any(call[0] == "token" for call in bank.calls)


def test_two_concurrent_pay_requests_create_only_one_bank_instruction(bank_app):
    app, client, bank = bank_app
    connect(client)
    invoice = approved(app, client)
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(
            pool.map(
                lambda key: initiate(client, invoice, key=key),
                ["parallel-bank-pay-1", "parallel-bank-pay-2"],
            )
        )
    # A loser can observe either the lock or the newly reserved remainder,
    # depending on when its balance query sees the first transaction's commit.
    assert sum(response.status_code == 200 for response in results) == 1
    assert all(response.status_code in {200, 409, 422} for response in results)
    assert len([call for call in bank.calls if call[0] == "initiate"]) == 1


def test_two_browser_consent_attempts_cannot_execute_twice(bank_app, monkeypatch):
    app, client, bank = bank_app
    connect(client)
    invoice = approved(app, client)
    operation = initiate(client, invoice).json()
    first = authorize(client, "payment", operation["id"])
    entered, release = Event(), Event()
    original = bank.token

    def delayed(code=None):
        if code == "slow-grant":
            entered.set()
            assert release.wait(5)
        return original(code)

    monkeypatch.setattr(bank, "token", delayed)
    with ThreadPoolExecutor(max_workers=2) as pool:
        slow = pool.submit(complete, client, first, "slow-grant")
        assert entered.wait(5)
        second = authorize(client, "payment", operation["id"])
        done = complete(client, second, "fast-grant")
        release.set()
        late = slow.result(timeout=5)
    assert done.status_code == 200
    assert late.status_code == 409
    assert len([call for call in bank.calls if call[0] == "execute"]) == 1


def test_pending_bank_payment_survives_restart_without_reinitiation(bank_app):
    first, client, bank = bank_app
    connect(client)
    invoice = approved(first, client)
    operation = initiate(client, invoice).json()
    second = create_app(first.state.settings, boc=bank)
    with TestClient(second) as restarted:
        grant = authorize(restarted, "payment", operation["id"])
        assert complete(restarted, grant).status_code == 200
        assert initiate(restarted, invoice).json()["id"] == operation["id"]
        view = restarted.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()
        assert view["paid_amount"] == "680.00" and len(view["payments"]) == 1
    assert len([call for call in bank.calls if call[0] == "initiate"]) == 1
    assert len([call for call in bank.calls if call[0] == "execute"]) == 1


def test_failed_read_after_identified_instruction_cannot_release_reservation(bank_app, monkeypatch):
    app, client, bank = bank_app
    connect(client)
    invoice = approved(app, client)
    original = bank.initiate

    def without_sca(*args):
        receipt = original(*args)
        receipt["authCodeNeeded"] = False
        return receipt

    def unavailable(*_):
        raise UpstreamError("Bank read unavailable", status=503)

    monkeypatch.setattr(bank, "initiate", without_sca)
    monkeypatch.setattr(bank, "payment", unavailable)
    response = initiate(client, invoice)
    assert response.status_code == 202 and response.json()["status"] == "unknown"
    view = client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()
    assert view["reserved_amount"] == "680.00" and view["paid_amount"] == "0.00"
    assert view["pending_operation_id"] == response.json()["id"]
    assert len([call for call in bank.calls if call[0] == "initiate"]) == 1


def test_completed_transfer_is_monotonic_and_private_details_are_not_public(bank_app):
    app, client, _bank = bank_app
    connect(client)
    invoice = approved(app, client)
    operation = initiate(client, invoice).json()
    assert complete(client, authorize(client, "payment", operation["id"])).status_code == 200
    app.state.boc.mark_unknown(operation["id"])
    app.state.workflow._fail(operation["id"], False, "Late failure from another request")
    view = client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()
    assert view["paid_amount"] == "680.00" and view["payments"][0]["bank_stage"] == "completed"
    public = client.get("/api/public/invoices").text
    assert all(
        value not in public
        for value in (
            "test-debtor",
            "test-creditor",
            "TESTBANK",
            "user-token-private",
            "fake-secret",
        )
    )


def test_lost_subscription_activation_is_recovered_by_get_only(bank_app, monkeypatch):
    app, client, bank = bank_app
    original = bank.activate_subscription

    def lost(*args):
        original(*args)
        raise UpstreamError("Activation response lost", ambiguous=True)

    monkeypatch.setattr(bank, "activate_subscription", lost)
    client.post(
        "/api/boc/subscriptions",
        headers=OFFICER | {"Idempotency-Key": "bank-subscription-001"},
        json={},
    )
    grant = authorize(client, "subscription")
    assert complete(client, grant).status_code == 502
    assert client.get("/api/boc/connection", headers=OFFICER).json()["status"] == "unknown"
    refreshed = client.get("/api/boc/connection?refresh=true", headers=OFFICER)
    assert refreshed.status_code == 200 and refreshed.json()["status"] == "active"
    assert client.get("/api/boc/accounts", headers=OFFICER).status_code == 200
    assert len([c for c in bank.calls if c[0] == "activate"]) == 1


def test_definitely_failed_subscription_creation_can_retry_with_new_key(bank_app, monkeypatch):
    _app, client, bank = bank_app
    original = bank.create_subscription
    attempts = []

    def rejected_once(payload):
        attempts.append(payload)
        if len(attempts) == 1:
            raise UpstreamError("BoC returned HTTP 403", status=403)
        return original(payload)

    monkeypatch.setattr(bank, "create_subscription", rejected_once)
    headers = OFFICER | {"Idempotency-Key": "rejected-subscription-1"}
    assert client.post("/api/boc/subscriptions", headers=headers, json={}).status_code == 502
    assert (
        client.post("/api/boc/subscriptions", headers=headers, json={}).json()["status"] == "failed"
    )
    assert len(attempts) == 1
    response = client.post(
        "/api/boc/subscriptions",
        headers=OFFICER | {"Idempotency-Key": "rejected-subscription-2"},
        json={},
    )
    assert response.status_code == 200 and response.json()["status"] == "awaiting_authorization"
    assert len(attempts) == 2


def test_badstate_preserves_bank_state_without_exchanging_or_reopening_consent(bank_app):
    app, client, bank = bank_app
    client.post(
        "/api/boc/subscriptions",
        headers=OFFICER | {"Idempotency-Key": "badstate-subscription"},
        json={},
    )
    grant = authorize(client, "subscription")
    state = parse_qs(urlsplit(grant["authorization_url"]).query)["state"][0]
    response = client.post(
        "/api/boc/consents/complete",
        headers=OFFICER,
        json={
            "redirect_url": "https://localhost/?" + urlencode({"state": state, "error": "badstate"})
        },
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "boc_oauth_badstate"
    refreshed = client.get("/api/boc/connection?refresh=true", headers=OFFICER).json()
    assert refreshed["status"] == "awaiting_authorization"
    assert refreshed["bank_status"] == "INPROGRESS" and refreshed["oauth_error"] == "badstate"
    assert len(refreshed["selected_accounts"]) == 2
    assert not [call for call in bank.calls if call[0] in {"token", "activate"}]
    response = client.post("/api/boc/authorize", headers=OFFICER, json={"purpose": "subscription"})
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "boc_subscription_restart_required"
    with app.state.sessions() as db:
        assert db.get(BocConsent, grant["consent_id"]).status == "failed"


def test_new_connection_profile_preserves_previous_attempt_and_default_identity(
    bank_app, monkeypatch
):
    app, client, bank = bank_app
    settings = app.state.settings
    expected = fingerprint(
        {
            "client": settings.boc_client_id.get_secret_value(),
            "url": settings.boc_base_url,
            "redirect": settings.boc_redirect_uri,
        }
    )
    first = client.post(
        "/api/boc/subscriptions",
        headers=OFFICER | {"Idempotency-Key": "profile-subscription-1"},
        json={},
    ).json()
    assert first["connection_id"] == expected and first["profile"] == "default"
    grant = authorize(client, "subscription")
    settings.boc_connection_profile = "retry-1"
    monkeypatch.setattr(
        bank, "create_subscription", lambda _: {"subscriptionId": "sub-retry", "status": "PENDING"}
    )
    response = client.post(
        "/api/boc/subscriptions",
        headers=OFFICER | {"Idempotency-Key": "profile-subscription-2"},
        json={},
    )
    assert response.status_code == 200
    second = response.json()
    assert second["subscription_id"] == "sub-retry" and second["profile"] == "retry-1"
    assert second["connection_id"] != expected
    assert complete(client, grant).json()["error"]["code"] == "boc_invalid_state"
    with app.state.sessions() as db:
        assert len(db.scalars(select(BocConnection)).all()) == 2
        assert db.get(BocConnection, expected).subscription_id == "sub-test"
        assert db.get(BocConsent, grant["consent_id"]).status == "pending"


@pytest.mark.parametrize("status", ["sending", "submitted", "pending", "unknown"])
def test_new_profile_cannot_bypass_unresolved_bank_payments(bank_app, status):
    app, client, bank = bank_app
    connect(client)
    invoice = approved(app, client)
    operation = initiate(client, invoice).json()
    with app.state.sessions() as db:
        bank_payment = db.get(BocPayment, operation["id"])
        db.get(Payment, bank_payment.payment_id).status = status
        db.commit()
    app.state.settings.boc_connection_profile = "retry-locked"
    response = client.post(
        "/api/boc/subscriptions",
        headers=OFFICER | {"Idempotency-Key": "profile-subscription-locked"},
        json={},
    )
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "boc_pending_payments"
    assert len([call for call in bank.calls if call[0] == "subscription"]) == 1


def test_attach_existing_active_consent_uses_only_reads_and_survives_restart(bank_app):
    app, client, bank = bank_app
    bank.active = True
    headers = OFFICER | {"Idempotency-Key": "attach-active-001"}
    body = {"subscription_id": "sub-test"}
    response = client.post("/api/boc/subscriptions/attach", headers=headers, json=body)
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "active" and response.json()["bank_status"] == "ACTV"
    assert len(client.get("/api/boc/accounts", headers=OFFICER).json()["items"]) == 2
    assert (
        client.post("/api/boc/subscriptions/attach", headers=headers, json=body).json()
        == response.json()
    )
    conflict = client.post(
        "/api/boc/subscriptions/attach", headers=headers, json={"subscription_id": "another"}
    )
    assert conflict.status_code == 409
    assert conflict.json()["error"]["code"] == "idempotency_conflict"
    assert not [
        call
        for call in bank.calls
        if call[0] in {"token", "activate", "subscription", "initiate", "execute"}
    ]
    with app.state.sessions() as db:
        assert db.scalars(select(BocConsent)).all() == []
        operation = db.scalar(
            select(Operation).where(Operation.action == "boc_attach_subscription")
        )
        assert (
            operation.status == "succeeded"
            and operation.response["source"] == "existing_bank_consent"
        )
    restarted = create_app(app.state.settings, boc=bank)
    with TestClient(restarted) as fresh:
        assert fresh.get("/api/boc/connection", headers=OFFICER).json()["status"] == "active"
        assert fresh.get("/api/boc/accounts", headers=OFFICER).status_code == 200


@pytest.mark.parametrize(
    "change,code",
    [
        ({"status": "PENDING"}, "boc_subscription_not_active"),
        ({"status": "INPROGRESS"}, "boc_subscription_not_active"),
        ({"expirationDate": "01/01/2000"}, "boc_consent_expired"),
        ({"expirationDate": "bad-date"}, "boc_invalid_expiration"),
        ({"selectedAccounts": []}, None),
        ({"selectedAccounts": [{"accountId": "unrelated-account"}]}, None),
    ],
)
def test_attach_requires_live_bank_proof_without_fallback(bank_app, monkeypatch, change, code):
    app, client, bank = bank_app
    bank.active = True
    original = bank.get_subscription
    monkeypatch.setattr(bank, "get_subscription", lambda sid: original(sid) | change)
    response = client.post(
        "/api/boc/subscriptions/attach",
        headers=OFFICER | {"Idempotency-Key": "attach-invalid-001"},
        json={"subscription_id": "sub-test"},
    )
    assert response.status_code == (409 if code else 502), response.text
    if code:
        assert response.json()["error"]["code"] == code
    with app.state.sessions() as db:
        assert db.scalars(select(BocConnection)).all() == []
        assert (
            db.scalars(select(Operation).where(Operation.action == "boc_attach_subscription")).all()
            == []
        )


def test_attach_preserves_old_profiles_and_cannot_bypass_pending_payment(bank_app, monkeypatch):
    app, client, bank = bank_app
    connect(client)
    invoice = approved(app, client)
    initiate(client, invoice)
    original_id = client.get("/api/boc/connection", headers=OFFICER).json()["connection_id"]
    app.state.settings.boc_connection_profile = "attach-retry"
    response = client.post(
        "/api/boc/subscriptions/attach",
        headers=OFFICER | {"Idempotency-Key": "attach-blocked-001"},
        json={"subscription_id": "another-active"},
    )
    assert (
        response.status_code == 409 and response.json()["error"]["code"] == "boc_pending_payments"
    )
    with app.state.sessions() as db:
        assert len(db.scalars(select(BocConnection)).all()) == 1
        assert db.get(BocConnection, original_id).subscription_id == "sub-test"


def test_attach_cannot_replace_history_or_duplicate_subscription(bank_app):
    app, client, bank = bank_app
    connect(client)
    headers = OFFICER | {"Idempotency-Key": "attach-duplicate-001"}
    body = {"subscription_id": "sub-test"}
    response = client.post("/api/boc/subscriptions/attach", headers=headers, json=body)
    assert (
        response.status_code == 409 and response.json()["error"]["code"] == "boc_connection_exists"
    )
    app.state.settings.boc_connection_profile = "different"
    response = client.post("/api/boc/subscriptions/attach", headers=headers, json=body)
    assert (
        response.status_code == 409
        and response.json()["error"]["code"] == "boc_subscription_already_attached"
    )


def test_attach_respects_bank_access_denial_without_local_connection(bank_app, monkeypatch):
    app, client, bank = bank_app

    def denied(_subscription_id):
        raise UpstreamError("BoC returned HTTP 403", status=403)

    monkeypatch.setattr(bank, "get_subscription", denied)
    response = client.post(
        "/api/boc/subscriptions/attach",
        headers=OFFICER | {"Idempotency-Key": "attach-denied-001"},
        json={"subscription_id": "inaccessible-subscription"},
    )
    assert response.status_code == 502
    assert client.get("/api/boc/connection", headers=OFFICER).json()["status"] == "disconnected"
    with app.state.sessions() as db:
        assert (
            db.scalars(select(Operation).where(Operation.action == "boc_attach_subscription")).all()
            == []
        )


@pytest.mark.parametrize("headers", [{}, CONTRACTOR, SERVICE])
def test_attach_is_officer_only(bank_app, headers):
    _app, client, bank = bank_app
    bank.active = True
    response = client.post(
        "/api/boc/subscriptions/attach",
        headers=headers | {"Idempotency-Key": "attach-role-001"},
        json={"subscription_id": "sub-test"},
    )
    assert response.status_code == (401 if not headers else 403)
