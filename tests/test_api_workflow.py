from copy import deepcopy

from fastapi.testclient import TestClient
from sqlalchemy import select

from backend.config import Settings
from backend.errors import UpstreamError
from backend.main import create_app
from backend.models import DemoDocument, Invoice, InvoiceLine, SyncState

from .conftest import CONTRACTOR, OFFICER, SERVICE, approve, prepare_result, verify


def test_full_data_flow_partial_payment_and_public_privacy(client, invoice):
    assert invoice["amount"] == "850.00"
    assert invoice["verified_amount"] is None
    assert client.get("/api/public/invoices").json()["total"] == 0
    invoice = verify(client, invoice)
    assert invoice["verified_amount"] == "680.00"
    assert invoice["status"] == "needs_review"
    approve(client, invoice)
    headers = OFFICER | {"Idempotency-Key": "pay-partial-001"}
    response = client.post(
        f"/api/invoices/{invoice['id']}/pay", headers=headers, json={"version": invoice["version"]}
    )
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "succeeded"
    paid = client.get(f"/api/invoices/{invoice['id']}", headers=CONTRACTOR).json()
    assert paid["paid_amount"] == "680.00"
    assert paid["outstanding_amount"] == "170.00"
    assert paid["approved_settled"] is True
    assert paid["status"] == "partially_paid"
    assert paid["source_status"] == "Approved"
    assert len(paid["payments"]) == 1
    retry = client.post(
        f"/api/invoices/{invoice['id']}/pay", headers=headers, json={"version": invoice["version"]}
    )
    assert retry.json()["id"] == response.json()["id"]
    assert (
        len(client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()["payments"]) == 1
    )
    public = client.get("/api/public/invoices").json()
    assert public["items"][0]["paid_amount"] == "680.00"
    assert not (
        {"raw", "payments", "events", "decision_note", "external_id"} & set(public["items"][0])
    )


def test_no_approval_without_verification(client, invoice):
    response = client.post(
        f"/api/invoices/{invoice['id']}/approve",
        headers=OFFICER | {"Idempotency-Key": "approve-before-check"},
        json={"version": 1},
    )
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "verification_required"


def test_override_requires_note_and_stale_versions_rejected(client, invoice):
    invoice = verify(client, invoice)
    path = f"/api/invoices/{invoice['id']}/approve"
    headers = OFFICER | {"Idempotency-Key": "approval-override-001"}
    response = client.post(path, headers=headers, json={"version": 1, "amount": "700.00"})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "override_note_required"
    assert client.post(path, headers=headers, json={"version": 99}).status_code == 409
    assert (
        client.post(
            path,
            headers=headers,
            json={
                "version": 1,
                "amount": "700.00",
                "note": "Officer reviewed additional documents",
            },
        ).json()["status"]
        == "succeeded"
    )


def test_reject_before_approval_only(client, invoice):
    path = f"/api/invoices/{invoice['id']}"
    response = client.post(
        path + "/reject",
        headers=OFFICER | {"Idempotency-Key": "reject-001"},
        json={"version": 1, "rejection_reason": "Please split the work items"},
    )
    assert response.json()["status"] == "succeeded"
    assert client.get(path, headers=CONTRACTOR).json()["status"] == "rejected"
    assert (
        client.post(
            path + "/pay",
            headers=OFFICER | {"Idempotency-Key": "reject-pay-001"},
            json={"version": 1},
        ).status_code
        == 409
    )


def test_access_controls(client, invoice):
    assert client.get("/api/invoices").status_code == 401
    assert client.post("/api/sync/jinius", headers=CONTRACTOR).status_code == 403
    assert client.post(
        f"/api/invoices/{invoice['id']}/approve", headers=SERVICE, json={"version": 1}
    ).status_code in {403, 422}
    run, payload = prepare_result(client, invoice)
    assert (
        client.post(
            f"/api/verification-runs/{run['id']}/result", headers=OFFICER, json=payload
        ).status_code
        == 403
    )


def test_sync_is_idempotent_and_does_not_erase_verification(client, invoice):
    invoice = verify(client, invoice)
    for _ in range(2):
        assert client.post("/api/sync/jinius", headers=OFFICER).status_code == 200
    view = client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()
    assert view["verified_amount"] == "680.00"
    assert view["version"] == 1
    assert len(view["lines"]) == 10
    assert len([event for event in view["events"] if event["kind"] == "received"]) == 1


def test_source_change_invalidates_result_before_approval(client, app, invoice):
    invoice = verify(client, invoice)
    with app.state.sessions() as db:
        doc = db.get(DemoDocument, invoice["external_id"])
        raw = deepcopy(doc.raw)
        raw["lineItems"][0]["price"] = "90.00"
        raw["totalAmount"] = "855.00"
        doc.raw = raw
        db.commit()
    client.post("/api/sync/jinius", headers=OFFICER)
    changed = client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()
    assert changed["version"] == 2
    assert changed["verified_amount"] is None
    assert changed["amount"] == "855.00"
    assert len(changed["lines"]) == 10
    with app.state.sessions() as db:
        assert (
            len(list(db.scalars(select(InvoiceLine)))) == 20
        )  # old evidence retains its source lines


def test_change_after_approval_blocks_payment_until_adoption(client, app, invoice):
    invoice = verify(client, invoice)
    approve(client, invoice)
    with app.state.sessions() as db:
        doc = db.get(DemoDocument, invoice["external_id"])
        raw = deepcopy(doc.raw)
        raw["totalAmount"], raw["lineItems"][0]["price"] = "855.00", "90.00"
        doc.raw = raw
        db.commit()
    response = client.post(
        f"/api/invoices/{invoice['id']}/pay",
        headers=OFFICER | {"Idempotency-Key": "changed-pay-001"},
        json={"version": 1},
    )
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "invoice_locked"
    adopted = client.post(
        f"/api/invoices/{invoice['id']}/adopt-source-change",
        headers=OFFICER,
        json={"version": 1, "note": "Acknowledged corrected invoice"},
    )
    assert adopted.status_code == 200, adopted.text
    assert adopted.json()["version"] == 2
    assert adopted.json()["approved_amount"] is None


def test_timeout_after_payment_requires_reconciliation_not_resend(
    client, app, invoice, monkeypatch
):
    invoice = verify(client, invoice)
    approve(client, invoice)
    original = app.state.jinius.pay
    calls = []

    def timed_out(external_id, amount):
        calls.append(amount)
        original(external_id, amount)
        raise UpstreamError("Connection lost after send", ambiguous=True)

    monkeypatch.setattr(app.state.jinius, "pay", timed_out)
    path = f"/api/invoices/{invoice['id']}/pay"
    headers = OFFICER | {"Idempotency-Key": "timeout-pay-001"}
    response = client.post(path, headers=headers, json={"version": 1})
    assert response.status_code == 202
    operation = response.json()
    assert operation["status"] == "unknown"
    assert client.post(path, headers=headers, json={"version": 1}).json()["id"] == operation["id"]
    assert (
        client.post(
            path, headers=OFFICER | {"Idempotency-Key": "timeout-pay-002"}, json={"version": 1}
        ).status_code
        == 409
    )
    assert calls == ["680.00"]
    remote = app.state.jinius.get_invoice(invoice["external_id"])
    reconciled = client.post(
        f"/api/operations/{operation['id']}/reconcile",
        headers=OFFICER,
        json={"external_payment_id": remote["payments"][0]["id"]},
    )
    assert reconciled.status_code == 200, reconciled.text
    assert reconciled.json()["status"] == "succeeded"
    paid = client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()
    assert paid["paid_amount"] == "680.00"
    assert paid["reserved_amount"] == "0.00"
    assert len(paid["payments"]) == 1


def test_pending_payment_is_not_published_or_marked_paid(client, app, invoice, monkeypatch):
    invoice = verify(client, invoice)
    approve(client, invoice)
    monkeypatch.setattr(
        app.state.jinius,
        "pay",
        lambda *_: {"id": "pending-provider-001", "paymentAmount": "680.00", "status": "Pending"},
    )
    response = client.post(
        f"/api/invoices/{invoice['id']}/pay",
        headers=OFFICER | {"Idempotency-Key": "pending-pay-001"},
        json={"version": 1},
    )
    assert response.json()["status"] == "succeeded"  # submission accepted, not completion
    view = client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()
    assert view["paid_amount"] == "0.00"
    assert view["reserved_amount"] == "680.00"
    assert client.get("/api/public/invoices").json()["total"] == 0
    assert (
        client.post(
            f"/api/invoices/{invoice['id']}/pay",
            headers=OFFICER | {"Idempotency-Key": "pending-pay-002"},
            json={"version": 1},
        ).status_code
        == 422
    )


def test_contractor_does_not_see_other_suppliers(client, app, invoice):
    with app.state.sessions() as db:
        inv = db.get(Invoice, invoice["id"])
        inv.contractor_key = "another-supplier"
        db.commit()
    assert client.get("/api/invoices", headers=CONTRACTOR).json()["total"] == 0
    assert client.get(f"/api/invoices/{invoice['id']}", headers=CONTRACTOR).status_code == 404


def test_failed_sync_preserves_cursor(client, app, invoice, monkeypatch):
    with app.state.sessions() as db:
        before = db.get(SyncState, "jinius").cursor
    monkeypatch.setattr(app.state.jinius, "list_payable", lambda *_: [{"id": "missing-document"}])
    assert client.post("/api/sync/jinius", headers=OFFICER).status_code == 502
    with app.state.sessions() as db:
        state = db.get(SyncState, "jinius")
        assert state.cursor == before
        assert state.lease_token is None
        assert state.last_error


def test_data_and_demo_provider_survive_restart(tmp_path):
    settings = Settings(database_url=f"sqlite:///{tmp_path / 'persist.db'}", _env_file=None)
    first = create_app(settings)
    with TestClient(first) as client:
        client.post("/api/sync/jinius", headers=OFFICER)
        invoice = client.get("/api/invoices", headers=OFFICER).json()["items"][0]
        invoice = client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()
        invoice = verify(client, invoice)
        approve(client, invoice)
        response = client.post(
            f"/api/invoices/{invoice['id']}/pay",
            headers=OFFICER | {"Idempotency-Key": "persist-pay-001"},
            json={"version": 1},
        )
        operation_id = response.json()["id"]
    second = create_app(settings)
    with TestClient(second) as client:
        assert client.post("/api/sync/jinius", headers=OFFICER).status_code == 200
        view = client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()
        assert view["paid_amount"] == "680.00"
        retry = client.post(
            f"/api/invoices/{invoice['id']}/pay",
            headers=OFFICER | {"Idempotency-Key": "persist-pay-001"},
            json={"version": 1},
        )
        assert retry.json()["id"] == operation_id
        assert len(view["payments"]) == 1
