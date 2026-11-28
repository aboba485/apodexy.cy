import json
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select

from backend.config import Settings
from backend.errors import UpstreamError
from backend.main import create_app
from backend.models import (
    DemoDocument,
    Evidence,
    Invoice,
    InvoicePublication,
    Operation,
    Payment,
    PublishedPayment,
    VerificationRun,
)
from backend.worker import run_cycle

from .conftest import OFFICER, approve, verify


def pay(client, invoice, key="public-pay-001"):
    response = client.post(
        f"/api/invoices/{invoice['id']}/pay",
        headers=OFFICER | {"Idempotency-Key": key},
        json={"version": invoice["version"]},
    )
    assert response.status_code == 200 and response.json()["status"] == "succeeded", response.text


def change_source(app, external_id, *, reopen=False):
    with app.state.sessions() as db:
        document = db.get(DemoDocument, external_id)
        raw = deepcopy(document.raw)
        raw["lineItems"][0].update(price="135.00", description="Changed work description")
        raw["totalAmount"] = "900.00"
        raw["contractNumber"] = "CHANGED-CONTRACT"
        if reopen:
            raw["status"] = "WaitingApproval"
        document.raw = raw
        db.commit()


def test_partial_spend_survives_source_conflict_with_historical_amounts(client, app, invoice):
    invoice = verify(client, invoice)
    approve(client, invoice)
    pay(client, invoice)
    before = client.get("/api/public/invoices").json()
    assert before["items"][0]["paid_amount"] == "680.00"
    assert before["items"][0]["work_types"] == ["lighting"]
    assert "освещения" in before["items"][0]["work_description"]
    change_source(app, invoice["external_id"])
    assert client.post("/api/sync/jinius", headers=OFFICER).status_code == 200
    changed = client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()
    assert changed["source_conflict"] is True
    assert client.get("/api/public/invoices").json() == before
    assert (
        client.post(
            f"/api/invoices/{invoice['id']}/pay",
            headers=OFFICER | {"Idempotency-Key": "public-locked-payment"},
            json={"version": 1},
        ).json()["error"]["code"]
        == "invoice_locked"
    )


def test_late_confirmation_after_source_change_uses_approved_snapshot(
    client, app, invoice, monkeypatch
):
    invoice = verify(client, invoice)
    approve(client, invoice)
    original = app.state.jinius.pay

    def pending(external_id, amount):
        receipt = original(external_id, amount)
        receipt["status"] = "Pending"
        with app.state.sessions() as db:
            document = db.get(DemoDocument, external_id)
            raw = deepcopy(document.raw)
            raw["payments"][0] = receipt
            document.raw = raw
            db.commit()
        return receipt

    monkeypatch.setattr(app.state.jinius, "pay", pending)
    pay(client, invoice)
    assert client.get("/api/public/invoices").json()["total"] == 0
    change_source(app, invoice["external_id"])
    with app.state.sessions() as db:
        document = db.get(DemoDocument, invoice["external_id"])
        raw = deepcopy(document.raw)
        raw["payments"][0]["status"] = "Completed"
        document.raw = raw
        db.commit()
    assert client.post("/api/sync/jinius", headers=OFFICER).status_code == 200
    public = client.get("/api/public/invoices").json()["items"][0]
    assert public["billed_amount"] == "850.00"
    assert (
        public["verified_amount"] == public["approved_amount"] == public["paid_amount"] == "680.00"
    )
    assert public["outstanding_amount"] == "170.00"
    assert public["contract_number"] == invoice["contract_number"]


def test_reapproved_version_has_separate_history_without_double_counting(client, app, invoice):
    invoice = verify(client, invoice)
    approve(client, invoice)
    pay(client, invoice)
    original = client.get("/api/public/invoices").json()["items"][0]
    change_source(app, invoice["external_id"], reopen=True)
    client.post("/api/sync/jinius", headers=OFFICER)
    adopted = client.post(
        f"/api/invoices/{invoice['id']}/adopt-source-change",
        headers=OFFICER,
        json={"version": 1, "note": "Reviewed provider correction"},
    )
    assert adopted.status_code == 200, adopted.text
    run_cycle(app)
    current = client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()
    assert current["version"] == 2 and current["verified_amount"] == "730.00"
    approve(client, current, key="public-reapprove-002")
    pay(client, current, key="public-pay-002")
    public = client.get("/api/public/invoices").json()
    assert public["total"] == 2
    by_version = {item["version"]: item for item in public["items"]}
    assert by_version[1] == original
    assert by_version[2]["paid_amount"] == "50.00"
    assert by_version[2]["previously_paid_amount"] == "680.00"
    assert by_version[2]["outstanding_amount"] == "170.00"
    assert by_version[2]["billed_amount"] == "900.00"
    assert by_version[1]["publication_id"] != by_version[2]["publication_id"]
    page = client.get("/api/public/invoices?limit=1&offset=1").json()
    assert page["total"] == 2 and len(page["items"]) == 1
    assert (
        client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()["paid_amount"]
        == "730.00"
    )


@pytest.mark.parametrize("status", ["Pending", "Unknown", "Rejected"])
def test_noncompleted_payments_never_publish(client, app, invoice, status):
    invoice = verify(client, invoice)
    approve(client, invoice)
    with app.state.sessions() as db:
        document = db.get(DemoDocument, invoice["external_id"])
        raw = deepcopy(document.raw)
        raw["payments"] = [{"id": "not-completed-001", "paymentAmount": "680.00", "status": status}]
        document.raw = raw
        db.commit()
    assert client.post("/api/sync/jinius", headers=OFFICER).status_code == 200
    assert client.get("/api/public/invoices").json()["total"] == 0


def test_public_description_is_structured_and_contains_no_document_secrets(client, app, invoice):
    private_values = [
        "CY0011111111111111111111111111",
        "12345678A",
        "private@example.test",
        "sk-private-test-key",
        "INTERNAL-NOTE-ONLY",
    ]
    with app.state.sessions() as db:
        document = db.get(DemoDocument, invoice["external_id"])
        raw = deepcopy(document.raw)
        raw["lineItems"][0]["description"] = " ".join(private_values)
        raw["invoiceNumber"] = "<script>sk-private-test-key</script>"
        raw["seller"]["name"] = "Contractor 12345678A"
        raw["contractNumber"] = "IBAN CY0011111111111111111111111111"
        document.raw = raw
        db.commit()
    run_cycle(app)
    current = client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()
    approve(client, current)
    pay(client, current)
    result = client.get("/api/public/invoices").json()
    text = json.dumps(result)
    assert all(value not in text for value in private_values)
    entry = result["items"][0]
    assert entry["work_types"] == ["lighting"]
    assert entry["work_description"] == "Обслуживание освещения."
    assert entry["contractor"] == "Подрядчик" and entry["contract_number"] is None
    assert (
        not {"raw", "summary", "events", "payments", "decision_note", "external_id"} & entry.keys()
    )


def test_existing_sqlite_is_upgraded_without_rewriting_source_or_verification(tmp_path):
    settings = Settings(database_url=f"sqlite:///{tmp_path / 'legacy.db'}", _env_file=None)
    first = create_app(settings)
    with TestClient(first) as client:
        client.post("/api/sync/jinius", headers=OFFICER)
        invoice_id = client.get("/api/invoices", headers=OFFICER).json()["items"][0]["id"]
        invoice = client.get(f"/api/invoices/{invoice_id}", headers=OFFICER).json()
        invoice = verify(client, invoice)
        approve(client, invoice)
        pay(client, invoice)
        expected = client.get("/api/public/invoices").json()["items"][0]
        change_source(first, invoice["external_id"])
        client.post("/api/sync/jinius", headers=OFFICER)
        with first.state.sessions() as db:
            source = deepcopy(db.get(Invoice, invoice_id).raw)
            evidence = {e.id: deepcopy(e.data) for e in db.scalars(select(Evidence))}
            runs = {r.id: deepcopy(r.result) for r in db.scalars(select(VerificationRun))}
            counts = {
                model: db.scalar(select(func.count()).select_from(model))
                for model in (Invoice, Payment, Operation)
            }
        # Reproduce the exact old schema: the upgrade adds tables, no ALTER or data deletion.
        PublishedPayment.__table__.drop(first.state.engine)
        InvoicePublication.__table__.drop(first.state.engine)
    # Reproduce API + worker starting against the old database at the same time.
    with ThreadPoolExecutor(max_workers=2) as pool:
        second, third = list(pool.map(lambda _: create_app(settings), range(2)))
    with TestClient(second) as client:
        public = client.get("/api/public/invoices").json()
        assert public["total"] == 1
        upgraded = public["items"][0]
        assert {k: v for k, v in upgraded.items() if k != "publication_id"} == {
            k: v for k, v in expected.items() if k != "publication_id"
        }
        with second.state.sessions() as db:
            assert db.get(Invoice, invoice_id).source_conflict is True
            assert db.get(Invoice, invoice_id).raw == source
            assert {e.id: e.data for e in db.scalars(select(Evidence))} == evidence
            assert {r.id: r.result for r in db.scalars(select(VerificationRun))} == runs
            for model, count in counts.items():
                assert db.scalar(select(func.count()).select_from(model)) == count
    with TestClient(third) as client:
        assert client.get("/api/public/invoices").json() == public


def test_completed_payment_is_not_evidence_of_remittance_delivery(client, invoice):
    invoice = verify(client, invoice)
    approve(client, invoice)
    pay(client, invoice)
    capabilities = client.get("/api/integrations/status", headers=OFFICER).json()["payments"]
    assert capabilities["invoice_payment_notifications"] == "documented_provider_managed"
    assert capabilities["remittance_advice"] == "unverified"
    assert capabilities["remittance_delivery_tracking"] == "unavailable"
    events = client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()["events"]
    assert all("remittance" not in event["kind"] for event in events)


def test_reconciliation_cannot_publish_payment_in_a_different_currency(
    client, app, invoice, monkeypatch
):
    invoice = verify(client, invoice)
    approve(client, invoice)
    original = app.state.jinius.pay
    receipts = []

    def lose_response(*args):
        receipts.append(original(*args))
        raise UpstreamError("Response lost", ambiguous=True)

    monkeypatch.setattr(app.state.jinius, "pay", lose_response)
    operation = client.post(
        f"/api/invoices/{invoice['id']}/pay",
        headers=OFFICER | {"Idempotency-Key": "currency-reconcile-001"},
        json={"version": 1},
    ).json()
    assert operation["status"] == "unknown"
    with app.state.sessions() as db:
        document = db.get(DemoDocument, invoice["external_id"])
        raw = deepcopy(document.raw)
        raw["payments"][0]["currency"] = "USD"
        document.raw = raw
        db.commit()
    response = client.post(
        f"/api/operations/{operation['id']}/reconcile",
        headers=OFFICER,
        json={"external_payment_id": receipts[0]["id"]},
    )
    assert response.status_code == 502
    assert response.json()["error"]["code"] == "payment_currency_mismatch"
    assert client.get("/api/public/invoices").json()["total"] == 0
    view = client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()
    assert view["paid_amount"] == "0.00" and view["reserved_amount"] == "680.00"
    assert view["pending_operation_id"] == operation["id"]
