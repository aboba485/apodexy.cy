import threading
from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy.orm.exc import StaleDataError

from backend.models import Invoice

from .conftest import OFFICER, approve, verify


def test_concurrent_different_keys_cannot_send_two_payments(client, app, invoice, monkeypatch):
    invoice = verify(client, invoice)
    approve(client, invoice)
    entered, release = threading.Event(), threading.Event()
    original = app.state.jinius.pay
    calls = []

    def hold(external_id, amount):
        calls.append(amount)
        entered.set()
        assert release.wait(5)
        return original(external_id, amount)

    monkeypatch.setattr(app.state.jinius, "pay", hold)
    path = f"/api/invoices/{invoice['id']}/pay"
    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(
            client.post,
            path,
            headers=OFFICER | {"Idempotency-Key": "concurrent-pay-001"},
            json={"version": 1},
        )
        assert entered.wait(5)
        try:
            second = client.post(
                path,
                headers=OFFICER | {"Idempotency-Key": "concurrent-pay-002"},
                json={"version": 1},
            )
            assert second.status_code == 409, second.text
        finally:
            release.set()
        assert first.result().json()["status"] == "succeeded"
    assert calls == ["680.00"]


def test_stale_source_import_cannot_overwrite_a_concurrent_decision(app, invoice):
    with app.state.sessions() as older, app.state.sessions() as newer:
        stale = older.get(Invoice, invoice["id"])
        current = newer.get(Invoice, invoice["id"])
        current.pending_operation_id = "new-human-decision"
        current.revision += 1
        newer.commit()
        stale.version += 1
        stale.revision += 1
        stale.verified_cents = None
        with pytest.raises(StaleDataError):
            older.commit()
