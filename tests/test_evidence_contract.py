from copy import deepcopy
from datetime import timedelta

from backend.models import VerificationRun, now

from .conftest import OFFICER, SERVICE, prepare_result


def test_agent_cannot_supply_prices_or_amounts(client, invoice):
    run, payload = prepare_result(client, invoice)
    payload["verified_amount"] = "9999.00"
    response = client.post(
        f"/api/verification-runs/{run['id']}/result", headers=SERVICE, json=payload
    )
    assert response.status_code == 422


def test_result_requires_all_lines_and_matching_evidence(client, invoice):
    run, payload = prepare_result(client, invoice)
    url = f"/api/verification-runs/{run['id']}/result"
    missing = deepcopy(payload)
    missing["lines"].pop()
    assert (
        client.post(url, headers=SERVICE, json=missing).json()["error"]["code"]
        == "incomplete_result"
    )
    mismatched = deepcopy(payload)
    mismatched["lines"][0]["evidence_ids"] = payload["lines"][1]["evidence_ids"]
    assert (
        client.post(url, headers=SERVICE, json=mismatched).json()["error"]["code"]
        == "invalid_evidence"
    )


def test_result_is_idempotent_but_cannot_be_replaced(client, invoice):
    run, payload = prepare_result(client, invoice)
    path = f"/api/verification-runs/{run['id']}/result"
    assert client.post(path, headers=SERVICE, json=payload).status_code == 200
    assert client.post(path, headers=SERVICE, json=payload).status_code == 200
    payload["summary"] = "A different result"
    assert (
        client.post(path, headers=SERVICE, json=payload).json()["error"]["code"]
        == "result_conflict"
    )


def test_stale_metric_is_no_data_even_if_another_metric_is_fresh(client, app, invoice, monkeypatch):
    original = app.state.sensors.get_latest

    def stale_lamp(name, keys=None):
        latest = original(name, keys)
        if latest:
            latest["last_lamp_status"]["ts"] = int((now() - timedelta(days=200)).timestamp() * 1000)
            latest["active"] = {"value": "True", "ts": int(now().timestamp() * 1000)}
        return latest

    monkeypatch.setattr(app.state.sensors, "get_latest", stale_lamp)
    run, payload = prepare_result(client, invoice)
    lamp = next(item for item in run["evidence"] if item["device_id"] == "DEMO-L01")
    assert lamp["data"]["freshness"]["last_lamp_status"]["fresh"] is False
    response = client.post(
        f"/api/verification-runs/{run['id']}/result", headers=SERVICE, json=payload
    )
    assert response.json()["error"]["code"] == "stale_evidence"
    for line in payload["lines"]:
        line["verdict"] = "no_data"
    assert (
        client.post(
            f"/api/verification-runs/{run['id']}/result", headers=SERVICE, json=payload
        ).status_code
        == 200
    )
    view = client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()
    assert view["verified_amount"] == "0.00"


def test_mapping_invalidates_previous_snapshot(client, invoice):
    run, payload = prepare_result(client, invoice)
    response = client.patch(
        f"/api/invoices/{invoice['id']}/lines/{invoice['lines'][0]['id']}/device",
        headers=OFFICER,
        json={"version": 1, "device_id": "DEMO-L02"},
    )
    assert response.status_code == 200, response.text
    assert response.json()["version"] == 2
    assert response.json()["verified_amount"] is None
    assert (
        client.post(
            f"/api/verification-runs/{run['id']}/result", headers=SERVICE, json=payload
        ).json()["error"]["code"]
        == "stale_version"
    )
    assert client.get("/api/verification-runs?status=ready", headers=SERVICE).json() == []


def test_history_truncation_prevents_confirmation(client, app, invoice):
    app.state.settings.max_evidence_days = 1
    run, payload = prepare_result(client, invoice)
    assert any(e["data"].get("window", {}).get("truncated") for e in run["evidence"])
    response = client.post(
        f"/api/verification-runs/{run['id']}/result", headers=SERVICE, json=payload
    )
    assert response.json()["error"]["code"] == "incomplete_history"


def test_worker_recovers_abandoned_read_job(client, app, invoice):
    run_id = app.state.evidence.enqueue(invoice["id"], 1, "officer")
    with app.state.sessions() as db:
        run = db.get(VerificationRun, run_id)
        run.status = "collecting"
        run.lease_until = now() - timedelta(minutes=1)
        run.lease_token = "lost-worker"
        db.commit()
    app.state.evidence.collect(run_id)
    run = client.get(f"/api/verification-runs/{run_id}", headers=SERVICE).json()
    assert run["status"] == "ready"
    assert len(run["evidence"]) == 10
