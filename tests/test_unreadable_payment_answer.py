"""A payment request whose answer cannot be read is settled from the provider's own record.

Found on the Jinius integration platform on 29 November 2026: Jinius took and completed a
payment, but its answer to the request was not a payment receipt this backend recognises.
The operation stayed "unknown" although the invoice at Jinius showed the completed payment.
"""

from copy import deepcopy

from sqlalchemy import select

from backend.errors import UpstreamError
from backend.models import DemoDocument, Invoice, Operation, Payment
from backend.normalization import normalize_payment
from backend.worker import run_cycle

from .conftest import OFFICER, approve, verify


def pay(client, invoice, key):
    return client.post(
        f"/api/invoices/{invoice['id']}/pay",
        headers=OFFICER | {"Idempotency-Key": key},
        json={"version": 1},
    )


def answers_unreadably(app, monkeypatch, times=1):
    """The provider takes the payment ``times`` times and answers with something else."""
    real = app.state.jinius.pay

    def unreadable(*args, **kwargs):
        for _ in range(times):
            real(*args, **kwargs)
        return {"accepted": True}

    monkeypatch.setattr(app.state.jinius, "pay", unreadable)


def state(app, client, invoice, operation_id):
    with app.state.sessions() as db:
        operation = db.get(Operation, operation_id)
        locked = db.get(Invoice, invoice["id"]).pending_operation_id
        return (
            operation.status,
            locked,
            client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json(),
        )


def test_unreadable_answer_is_settled_from_the_provider_record(client, app, invoice, monkeypatch):
    invoice = verify(client, invoice)
    approve(client, invoice)
    answers_unreadably(app, monkeypatch)
    response = pay(client, invoice, "unreadable-answer-001")
    assert response.status_code == 202 and response.json()["status"] == "unknown"
    status, locked, seen = state(app, client, invoice, response.json()["id"])
    # Until the provider's record is read, nothing is assumed: locked, nothing paid.
    assert (status, locked, seen["paid_amount"]) == ("unknown", response.json()["id"], "0.00")
    with app.state.sessions() as db:
        assert db.get(Operation, response.json()["id"]).response == {"accepted": True}

    run_cycle(app)

    status, locked, seen = state(app, client, invoice, response.json()["id"])
    assert (status, locked, seen["paid_amount"]) == ("succeeded", None, "680.00")
    with app.state.sessions() as db:
        payments = list(db.scalars(select(Payment).where(Payment.invoice_id == invoice["id"])))
        # One payment, the provider's, now linked to the request that produced it.
        assert [(p.status, p.operation_id, bool(p.external_id)) for p in payments] == [
            ("completed", response.json()["id"], True)
        ]
    # The same request again is the same operation: nothing is sent twice.
    again = pay(client, invoice, "unreadable-answer-001")
    assert again.json()["id"] == response.json()["id"] and again.json()["status"] == "succeeded"


def test_two_possible_payments_are_left_for_the_officer(client, app, invoice, monkeypatch):
    invoice = verify(client, invoice)
    approve(client, invoice)
    answers_unreadably(app, monkeypatch, times=2)
    response = pay(client, invoice, "two-candidates-001")
    run_cycle(app)
    status, locked, _ = state(app, client, invoice, response.json()["id"])
    assert (status, locked) == ("unknown", response.json()["id"])


def test_a_request_with_no_trace_at_the_provider_stays_locked(client, app, invoice, monkeypatch):
    invoice = verify(client, invoice)
    approve(client, invoice)
    # A payment of the same amount that the provider already showed BEFORE the request
    # cannot be the one this request produced.
    with app.state.sessions() as db:
        doc = db.get(DemoDocument, invoice["external_id"])
        raw = deepcopy(doc.raw)
        raw["payments"] = [{"id": "earlier-340", "paymentAmount": "340.00", "status": "Completed"}]
        doc.raw = raw
        db.commit()
    assert client.post(f"/api/invoices/{invoice['id']}/refresh", headers=OFFICER).status_code == 200
    monkeypatch.setattr(
        app.state.jinius,
        "pay",
        lambda *_, **__: (_ for _ in ()).throw(UpstreamError("HTTP 500", ambiguous=True)),
    )
    response = pay(client, invoice, "no-trace-001")
    assert response.json()["status"] == "unknown"
    reads = []
    real = app.state.jinius.get_invoice
    monkeypatch.setattr(
        app.state.workflow.jinius,
        "get_invoice",
        lambda *args, **kwargs: reads.append(args) or real(*args, **kwargs),
    )
    settled = app.state.workflow.settle_observed_payments()
    # No candidate was saved, so the provider is not even asked.
    assert settled == 0 and reads == []
    run_cycle(app)
    status, locked, seen = state(app, client, invoice, response.json()["id"])
    assert (status, locked, seen["paid_amount"]) == ("unknown", response.json()["id"], "340.00")


def test_the_jinius_payment_record_is_read_with_its_reference(client, app, invoice):
    # The shape of a payment on an invoice of the integration platform, with test values.
    record = {
        "kind": "OneBankB2B",
        "id": "provider-payment-1",
        "transactionId": "t-1",
        "amount": 170,
        "currency": "EUR",
        "status": "Completed",
        "referenceNumber": "20261129030808",
    }
    assert normalize_payment(record) | {"raw": None} == {
        "external_id": "provider-payment-1",
        "amount_cents": 17000,
        "status": "completed",
        "reference": "20261129030808",
        "raw": None,
    }
    # A payment first seen without its reference gets it when the provider supplies it.
    invoice = verify(client, invoice)
    approve(client, invoice)
    for payments in ([{**record, "referenceNumber": None}], [record]):
        with app.state.sessions() as db:
            doc = db.get(DemoDocument, invoice["external_id"])
            doc.raw = deepcopy(doc.raw) | {"payments": payments}
            db.commit()
        client.post(f"/api/invoices/{invoice['id']}/refresh", headers=OFFICER)
    seen = client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()
    assert [p["reference"] for p in seen["payments"]] == ["20261129030808"]
