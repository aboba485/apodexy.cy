import pytest
from fastapi.testclient import TestClient

from backend.config import Settings
from backend.main import create_app

OFFICER = {"X-API-Key": "demo-officer-key"}
CONTRACTOR = {"X-API-Key": "demo-contractor-key"}
SERVICE = {"X-API-Key": "demo-service-key"}


@pytest.fixture
def app(tmp_path):
    return create_app(Settings(database_url=f"sqlite:///{tmp_path / 'test.db'}", _env_file=None))


@pytest.fixture
def client(app):
    with TestClient(app) as http:
        yield http


@pytest.fixture
def invoice(client):
    response = client.post("/api/sync/jinius", headers=OFFICER)
    assert response.status_code == 200, response.text
    page = client.get("/api/invoices", headers=OFFICER).json()
    return client.get(f"/api/invoices/{page['items'][0]['id']}", headers=OFFICER).json()


def prepare_result(client, invoice):
    response = client.post(
        f"/api/invoices/{invoice['id']}/evidence",
        headers=OFFICER,
        json={"version": invoice["version"]},
    )
    assert response.status_code == 202, response.text
    run = client.get(f"/api/verification-runs/{response.json()['id']}", headers=SERVICE).json()
    assert run["status"] == "ready", run
    by_line = {item["line_id"]: item for item in run["evidence"]}
    # This is test input for the FUTURE agent interface, not application verification logic.
    verdicts = []
    for line in invoice["lines"]:
        verdict = (
            "no_data"
            if line["code"] == "DEMO-L10"
            else ("not_confirmed" if line["code"] == "DEMO-L09" else "confirmed")
        )
        verdicts.append(
            {
                "line_id": line["id"],
                "verdict": verdict,
                "reason": "Test verifier output",
                "evidence_ids": [by_line[line["id"]]["id"]],
            }
        )
    payload = {
        "version": invoice["version"],
        "lines": verdicts,
        "summary": "Test result: eight confirmed, one off, one without data.",
    }
    return run, payload


def verify(client, invoice):
    run, payload = prepare_result(client, invoice)
    response = client.post(
        f"/api/verification-runs/{run['id']}/result", headers=SERVICE, json=payload
    )
    assert response.status_code == 200, response.text
    return client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()


def approve(client, invoice, key="approve-test-001"):
    response = client.post(
        f"/api/invoices/{invoice['id']}/approve",
        headers=OFFICER | {"Idempotency-Key": key},
        json={"version": invoice["version"]},
    )
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "succeeded", response.text
    return response.json()
