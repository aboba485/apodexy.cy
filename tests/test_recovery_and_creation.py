from copy import deepcopy

from sqlalchemy import select

from backend.errors import UpstreamError
from backend.integrations.demo import demo_invoice
from backend.models import DemoDocument, Operation, SourceSnapshot

from .conftest import CONTRACTOR, OFFICER, approve, verify


def test_invoice_creation_uses_contractor_and_is_idempotent(client):
    payload = demo_invoice()
    payload["invoiceNumber"] = "NEW-DEMO-001"
    request = {"payload": payload}
    headers = CONTRACTOR | {"Idempotency-Key": "create-new-invoice"}
    response = client.post("/api/contractor/invoices", headers=headers, json=request)
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "succeeded"
    assert (
        client.post("/api/contractor/invoices", headers=headers, json=request).json()["id"]
        == response.json()["id"]
    )
    assert (
        client.post(
            "/api/contractor/invoices",
            headers=CONTRACTOR | {"Idempotency-Key": "create-new-again"},
            json=request,
        ).status_code
        == 409
    )
    payload["seller"]["tin"] = "another-contractor"
    assert (
        client.post(
            "/api/contractor/invoices",
            headers=CONTRACTOR | {"Idempotency-Key": "create-wrong-seller"},
            json={"payload": payload},
        ).status_code
        == 403
    )


def test_creation_timeout_can_be_reconciled_without_creating_again(client, app, monkeypatch):
    payload = demo_invoice()
    payload["invoiceNumber"] = "CREATION-TIMEOUT-001"
    original = app.state.jinius.create_invoice
    ids = []

    def lose_response(raw):
        receipt = original(raw)
        ids.append(receipt["id"])
        raise UpstreamError("Connection lost", ambiguous=True)

    monkeypatch.setattr(app.state.jinius, "create_invoice", lose_response)
    response = client.post(
        "/api/contractor/invoices",
        headers=CONTRACTOR | {"Idempotency-Key": "creation-timeout-001"},
        json={"payload": payload},
    )
    assert response.json()["status"] == "unknown"
    assert (
        client.post(
            "/api/contractor/invoices",
            headers=CONTRACTOR | {"Idempotency-Key": "creation-timeout-002"},
            json={"payload": payload},
        ).status_code
        == 409
    )
    resolved = client.post(
        f"/api/operations/{response.json()['id']}/reconcile",
        headers=OFFICER,
        json={"external_invoice_id": ids[0]},
    )
    assert resolved.status_code == 200, resolved.text
    assert resolved.json()["status"] == "succeeded"
    assert len(ids) == 1


def test_rejected_payment_can_be_retried_with_new_key_only(client, app, invoice, monkeypatch):
    invoice = verify(client, invoice)
    approve(client, invoice)
    original = app.state.jinius.pay
    monkeypatch.setattr(
        app.state.jinius,
        "pay",
        lambda *_: {"id": "rejected-payment-001", "paymentAmount": "680.00", "status": "Rejected"},
    )
    url = f"/api/invoices/{invoice['id']}/pay"
    headers = OFFICER | {"Idempotency-Key": "definitive-reject-001"}
    failed = client.post(url, headers=headers, json={"version": 1}).json()
    assert failed["status"] == "failed"
    monkeypatch.setattr(app.state.jinius, "pay", original)
    assert client.post(url, headers=headers, json={"version": 1}).json()["id"] == failed["id"]
    assert (
        client.post(
            url, headers=OFFICER | {"Idempotency-Key": "definitive-retry-001"}, json={"version": 1}
        ).json()["status"]
        == "succeeded"
    )


def test_changed_idempotent_payload_is_rejected(client, invoice):
    invoice = verify(client, invoice)
    approve(client, invoice)
    url = f"/api/invoices/{invoice['id']}/pay"
    headers = OFFICER | {"Idempotency-Key": "same-key-different-body"}
    assert (
        client.post(url, headers=headers, json={"version": 1, "amount": "100.00"}).json()["status"]
        == "succeeded"
    )
    changed = client.post(url, headers=headers, json={"version": 1, "amount": "200.00"})
    assert changed.status_code == 409
    assert changed.json()["error"]["code"] == "idempotency_conflict"


def test_source_snapshots_preserve_original_document(client, app, invoice):
    with app.state.sessions() as db:
        doc = db.get(DemoDocument, invoice["external_id"])
        raw = deepcopy(doc.raw)
        raw["totalAmount"], raw["lineItems"][0]["price"] = "855.00", "90.00"
        doc.raw = raw
        db.commit()
    client.post("/api/sync/jinius", headers=OFFICER)
    source = client.get(f"/api/invoices/{invoice['id']}/source", headers=OFFICER).json()
    assert [item["document"]["totalAmount"] for item in source["snapshots"]] == ["850.00", "855.00"]
    assert source["latest"]["totalAmount"] == "855.00"
    assert (
        client.get(f"/api/invoices/{invoice['id']}/source", headers=CONTRACTOR).status_code == 403
    )
    with app.state.sessions() as db:
        assert len(list(db.scalars(select(SourceSnapshot)))) == 2


def test_paid_total_and_filter_pagination_agree(client, invoice):
    assert (
        client.get("/api/invoices?status=received&limit=1&offset=0", headers=OFFICER).json()[
            "total"
        ]
        == 1
    )
    assert (
        client.get("/api/invoices?status=received&limit=1&offset=1", headers=OFFICER).json()[
            "items"
        ]
        == []
    )
    invoice = verify(client, invoice)
    approve(client, invoice)
    client.post(
        f"/api/invoices/{invoice['id']}/pay",
        headers=OFFICER | {"Idempotency-Key": "filter-paid-001"},
        json={"version": 1},
    )
    assert client.get("/api/invoices?status=partially_paid", headers=OFFICER).json()["total"] == 1
    assert client.get("/api/invoices?status=paid", headers=OFFICER).json()["total"] == 0


def test_secret_values_do_not_appear_in_validation_errors(client):
    response = client.post(
        "/api/contractor/invoices",
        headers=CONTRACTOR | {"Idempotency-Key": "validation-error-001"},
        json={"payload": {}, "client_secret": "do-not-reflect-this"},
    )
    assert response.status_code == 422
    assert "do-not-reflect-this" not in response.text


def test_invoice_response_cannot_finalize_payment(client, app, invoice, monkeypatch):
    invoice = verify(client, invoice)
    approve(client, invoice)
    monkeypatch.setattr(app.state.jinius, "pay", lambda *_: demo_invoice())
    response = client.post(
        f"/api/invoices/{invoice['id']}/pay",
        headers=OFFICER | {"Idempotency-Key": "wrong-receipt-001"},
        json={"version": 1},
    )
    assert response.status_code == 202
    assert response.json()["status"] == "unknown"
    assert (
        client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()["paid_amount"]
        == "0.00"
    )


def test_unknown_operations_are_durable(client, app, invoice, monkeypatch):
    invoice = verify(client, invoice)
    approve(client, invoice)
    monkeypatch.setattr(
        app.state.jinius,
        "pay",
        lambda *_: (_ for _ in ()).throw(UpstreamError("Connection lost", ambiguous=True)),
    )
    response = client.post(
        f"/api/invoices/{invoice['id']}/pay",
        headers=OFFICER | {"Idempotency-Key": "durable-unknown-001"},
        json={"version": 1},
    )
    with app.state.sessions() as db:
        operation = db.get(Operation, response.json()["id"])
        assert operation.status == "unknown"
        assert operation.request["amount_cents"] == 68000


def test_external_payment_above_approval_is_flagged_for_review(client, app, invoice):
    invoice = verify(client, invoice)
    approve(client, invoice)
    with app.state.sessions() as db:
        doc = db.get(DemoDocument, invoice["external_id"])
        raw = deepcopy(doc.raw)
        raw["payments"] = [
            {"id": "external-large-payment", "paymentAmount": "850.00", "status": "Completed"}
        ]
        doc.raw = raw
        db.commit()
    refreshed = client.post(f"/api/invoices/{invoice['id']}/refresh", headers=OFFICER)
    assert refreshed.status_code == 200, refreshed.text
    assert refreshed.json()["source_conflict"] is True
    assert refreshed.json()["paid_amount"] == "850.00"
    assert client.get("/api/public/invoices").json()["total"] == 0
