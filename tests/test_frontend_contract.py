import json
from pathlib import Path

import pytest

from backend.api_models import (
    AnalysisOut,
    ErrorEnvelope,
    InvoiceDetail,
    InvoicePage,
    OperationOut,
    PublicPage,
)


@pytest.mark.parametrize(
    "origin",
    [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
)
def test_frontend_preflight_and_auth_errors_are_readable(client, origin):
    response = client.options(
        "/api/invoices",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "x-api-key,idempotency-key,content-type",
        },
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == origin
    response = client.get("/api/invoices", headers={"Origin": origin})
    assert response.status_code == 401
    assert response.headers["access-control-allow-origin"] == origin
    assert response.json()["error"]["code"] == "unauthorized"


def test_cors_does_not_allow_unconfigured_frontend_origin(client):
    response = client.options(
        "/api/invoices",
        headers={
            "Origin": "https://unconfigured.example",
            "Access-Control-Request-Method": "GET",
            "Access-Control-Request-Headers": "x-api-key",
        },
    )
    assert response.status_code == 400
    assert "access-control-allow-origin" not in response.headers


def test_committed_openapi_matches_app(app):
    path = Path(__file__).resolve().parents[1] / "docs/openapi.json"
    assert json.loads(path.read_text()) == app.openapi()


def test_frontend_fixtures_match_response_contracts():
    path = Path(__file__).resolve().parents[1] / "integration/frontend/fixtures.json"
    fixtures = json.loads(path.read_text())
    for key, model in {
        "received": InvoicePage,
        "analysis_accepted": AnalysisOut,
        "invoice": InvoiceDetail,
        "approval": OperationOut,
        "approved": InvoicePage,
        "payment": OperationOut,
        "partially_paid": InvoicePage,
        "public_spending": PublicPage,
        "unauthorized": ErrorEnvelope,
        "validation_error": ErrorEnvelope,
    }.items():
        model.model_validate(fixtures[key])
    assert fixtures["origin"] == "synthetic_demo"
