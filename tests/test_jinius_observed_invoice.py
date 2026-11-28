import json
from pathlib import Path

from backend.normalization import normalize_invoice

from .conftest import CONTRACTOR, OFFICER


def observed_invoice():
    return json.loads(
        (Path(__file__).parent / "fixtures/jinius/invoice_waiting_approval.json").read_text()
    )


def test_observed_document_fields_preserve_identity_amount_period_and_line():
    invoice = normalize_invoice(observed_invoice())
    assert invoice["number"] == "JINIUS-FIXTURE-001"
    assert invoice["contractor"] == "Fixture Lighting Contractor"
    assert invoice["contractor_key"] == "17852948P"
    assert invoice["buyer_key"] == "11496656Q"
    assert invoice["amount_cents"] == 8500
    assert invoice["pricing_supported"] is True
    assert invoice["period_start"] == "2026-11-26"
    assert invoice["period_end"] == "2026-11-27"
    assert invoice["lines"][0]["device_id"] == "YL1015"
    assert invoice["lines"][0]["amount_cents"] == 8500


def test_observed_invoice_import_is_visible_to_contractor_and_does_not_duplicate(
    client, app, monkeypatch
):
    raw = observed_invoice()
    monkeypatch.setattr(app.state.jinius, "list_payable", lambda *_: [raw])
    monkeypatch.setattr(app.state.jinius, "get_invoice", lambda *_: raw)
    for _ in range(2):
        response = client.post("/api/sync/jinius", headers=OFFICER)
        assert response.status_code == 200, response.text
    page = client.get("/api/invoices", headers=CONTRACTOR).json()
    assert page["total"] == 1
    invoice = page["items"][0]
    assert invoice["number"] == raw["documentNumber"]
    assert invoice["amount"] == "85.00"
    assert invoice["verified_amount"] is None
    assert invoice["source_status"] == "WaitingApproval"
    detail = client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()
    assert len(detail["lines"]) == 1
    assert detail["lines"][0]["code"] == "YL1015"
    source = client.get(f"/api/invoices/{invoice['id']}/source", headers=OFFICER).json()
    assert (
        source["latest"]["issuerLegalEntityDetails"]["registeredBusinessName"]
        == "Fixture Lighting Contractor"
    )
