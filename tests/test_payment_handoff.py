from sqlalchemy import func, select

from backend.errors import UpstreamError
from backend.models import Operation, Payment

from .conftest import CONTRACTOR, OFFICER, SERVICE, approve, verify


def test_payment_context_refreshes_balances_without_sending(client, app, invoice, monkeypatch):
    invoice = verify(client, invoice)
    approve(client, invoice)

    def never_send(*_):
        raise AssertionError("Reading payment context must not send money")

    monkeypatch.setattr(app.state.jinius, "pay", never_send)
    url = f"/api/invoices/{invoice['id']}/payment-context"
    for identity in (CONTRACTOR, SERVICE, {}):
        assert client.get(url, headers=identity).status_code in {401, 403}
    response = client.get(url, headers=OFFICER)
    assert response.status_code == 200, response.text
    context = response.json()
    assert context["available_amount"] == "680.00"
    assert context["payer_tin"] == app.state.settings.municipality_tin
    assert context["beneficiary_tin"] == app.state.settings.contractor_tin
    assert context["local_checks_passed"] is True
    assert context["bank_connection_status"] == "not_checked"
    assert context["beneficiary_account_status"] == "not_checked"
    assert len(context["context_hash"]) == 64
    assert "iban" not in response.text.lower()
    with app.state.sessions() as db:
        assert db.scalar(select(func.count()).select_from(Payment)) == 0


def test_boc_selection_never_falls_back_to_jinius(client, app, invoice, monkeypatch):
    invoice = verify(client, invoice)
    approve(client, invoice)
    app.state.settings.payment_executor = "boc"
    calls = []
    monkeypatch.setattr(app.state.jinius, "pay", lambda *args: calls.append(args))
    response = client.post(
        f"/api/invoices/{invoice['id']}/pay",
        headers=OFFICER | {"Idempotency-Key": "direct-boc-disabled"},
        json={"version": 1},
    )
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "payment_executor_unavailable"
    assert calls == []
    with app.state.sessions() as db:
        assert db.scalar(select(Operation).where(Operation.action == "pay")) is None
        assert db.scalar(select(func.count()).select_from(Payment)) == 0
    context = client.get(f"/api/invoices/{invoice['id']}/payment-context", headers=OFFICER).json()
    assert context["local_checks_passed"] is False
    assert "payment_executor_unavailable" in context["blockers"]
    capabilities = client.get("/api/integrations/status", headers=OFFICER).json()["payments"]
    assert capabilities["submission_implemented"] is False
    assert capabilities["external_settlement_recording"] == "not_implemented"


def test_unknown_jinius_payment_keeps_lock_when_executor_changes(client, app, invoice, monkeypatch):
    invoice = verify(client, invoice)
    approve(client, invoice)
    original = app.state.jinius.pay
    receipts = []

    def lose_response(*args):
        receipts.append(original(*args))
        raise UpstreamError("Response lost", ambiguous=True)

    monkeypatch.setattr(app.state.jinius, "pay", lose_response)
    url = f"/api/invoices/{invoice['id']}/pay"
    headers = OFFICER | {"Idempotency-Key": "unknown-native-payment"}
    operation = client.post(url, headers=headers, json={"version": 1}).json()
    assert operation["status"] == "unknown"
    with app.state.sessions() as db:
        stored = db.get(Operation, operation["id"])
        assert stored.request["payment_executor"] == "jinius"
        # Exercise legacy operations created before executor snapshots existed.
        stored.request = {k: v for k, v in stored.request.items() if k != "payment_executor"}
        db.commit()
    app.state.settings.payment_executor = "boc"
    assert client.post(url, headers=headers, json={"version": 1}).json()["id"] == operation["id"]
    blocked = client.post(
        url,
        headers=OFFICER | {"Idempotency-Key": "different-route-new-key"},
        json={"version": 1},
    )
    assert blocked.json()["error"]["code"] == "invoice_locked"
    context = client.get(f"/api/invoices/{invoice['id']}/payment-context", headers=OFFICER).json()
    assert "pending_operation" in context["blockers"]
    assert context["pending_operation_id"] == operation["id"]
    assert len(receipts) == 1
    # Recovery belongs to the original executor, even after configuration changes.
    resolved = client.post(
        f"/api/operations/{operation['id']}/reconcile",
        headers=OFFICER,
        json={"external_payment_id": receipts[0]["id"]},
    )
    assert resolved.status_code == 200, resolved.text
    assert resolved.json()["status"] == "succeeded"
    assert len(receipts) == 1
