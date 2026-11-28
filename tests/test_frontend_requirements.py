import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import date, datetime, timedelta
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select

from backend.auth import password_hash
from backend.config import Settings
from backend.main import create_app
from backend.models import (
    AuthSession,
    DemoDocument,
    FinancingOffer,
    FinancingTransfer,
    Invoice,
    InvoicePublication,
    VerificationRun,
    now,
)
from backend.presentation import evidence_panel
from backend.repository import ingest_invoice
from backend.worker import run_cycle


@pytest.fixture(scope="module")
def users():
    encoded = password_hash("a-test-password-only")
    return json.dumps(
        [
            {
                "username": "officer",
                "password_hash": encoded,
                "role": "officer",
                "organization_id": "11496656Q",
            },
            {
                "username": "contractor",
                "password_hash": encoded,
                "role": "contractor",
                "organization_id": "17852948P",
            },
            {
                "username": "other",
                "password_hash": encoded,
                "role": "contractor",
                "organization_id": "OTHER-ORG",
            },
        ]
    )


@pytest.fixture
def frontend(tmp_path, users):
    settings = Settings(
        database_url=f"sqlite:///{tmp_path / 'frontend.db'}",
        auth_users_json=users,
        financing_executor="demo",
        _env_file=None,
    )
    app = create_app(settings)
    with TestClient(app) as client:

        def sign(role):
            result = client.post("/api/demo/sign-in", json={"role": role})
            assert result.status_code == 200
            return {"Authorization": "Bearer " + result.json()["access_token"]}

        officer, contractor = sign("officer"), sign("contractor")
        assert client.post("/api/sync/jinius", headers=officer).status_code == 200
        invoice = client.get("/api/invoices", headers=officer).json()["items"][0]
        yield app, client, officer, contractor, invoice


def verified(frontend):
    app, client, officer, _contractor, invoice = frontend
    run_cycle(app)
    return client.get(f"/api/invoices/{invoice['id']}", headers=officer).json()


def approved(frontend, amount="680.00"):
    _app, client, officer, _contractor, _invoice = frontend
    invoice = verified(frontend)
    body = {"version": invoice["version"], "amount": amount}
    if amount != "680.00":
        body["note"] = "Officer override"
    response = client.post(
        f"/api/invoices/{invoice['id']}/approve",
        headers=officer | {"Idempotency-Key": "frontend-approve"},
        json=body,
    )
    assert response.status_code == 200, response.text
    return client.get(f"/api/invoices/{invoice['id']}", headers=officer).json()


def accepted(frontend, amount="680.00", key="frontend-advance"):
    _app, client, _officer, contractor, _invoice = frontend
    invoice = approved(frontend, amount)
    response = client.post(
        f"/api/financing/{invoice['financing']['id']}/accept",
        headers=contractor | {"Idempotency-Key": key},
        json={"version": invoice["version"]},
    )
    assert response.status_code == 200, response.text
    return invoice, response.json()


def test_sign_in_session_logout_and_no_cleartext_storage(frontend):
    app, client, _o, _c, _i = frontend
    response = client.post(
        "/api/auth/sign-in", json={"username": "contractor", "password": "a-test-password-only"}
    )
    assert response.status_code == 200
    data = response.json()
    token = data["access_token"]
    assert data["session"]["organization_id"] == "17852948P"
    assert "set-cookie" not in response.headers
    assert response.headers["cache-control"] == "no-store"
    headers = {"Authorization": "Bearer " + token}
    assert client.get("/api/auth/session", headers=headers).json()["role"] == "contractor"
    with app.state.sessions() as db:
        stored = db.get(AuthSession, hashlib.sha256(token.encode()).hexdigest())
        assert stored.token_hash != token and len(stored.token_hash) == 64
    assert client.post("/api/auth/sign-out", headers=headers).status_code == 200
    assert client.get("/api/auth/session", headers=headers).status_code == 401


def test_credentials_cannot_assign_role_or_org_and_rate_limit(frontend):
    _app, client, _o, _c, _i = frontend
    assert (
        client.post(
            "/api/auth/sign-in",
            json={"username": "contractor", "password": "a-test-password-only", "role": "officer"},
        ).status_code
        == 422
    )
    for _ in range(5):
        response = client.post(
            "/api/auth/sign-in", json={"username": "contractor", "password": "wrong"}
        )
        assert response.status_code == 401
        assert "wrong" not in response.text
    assert (
        client.post(
            "/api/auth/sign-in", json={"username": "contractor", "password": "wrong"}
        ).status_code
        == 429
    )


def test_expired_session_does_not_fall_back_to_privileged_api_key(frontend):
    app, client, _o, contractor, _i = frontend
    token = contractor["Authorization"].split()[1]
    with app.state.sessions() as db:
        db.get(AuthSession, hashlib.sha256(token.encode()).hexdigest()).expires_at = (
            now() - timedelta(seconds=1)
        )
        db.commit()
    response = client.get(
        "/api/auth/session", headers=contractor | {"X-API-Key": "demo-officer-key"}
    )
    assert response.status_code == 401 and response.json()["error"]["code"] == "session_expired"


def test_scoping_and_predecision_redaction_include_legacy_route_and_filters(frontend):
    app, client, officer, contractor, invoice = frontend
    card = verified(frontend)
    with app.state.sessions() as db:
        raw = deepcopy(db.get(DemoDocument, invoice["external_id"]).raw)
        raw.update(id="other-document", invoiceNumber="OTHER-001")
        raw["seller"]["tin"] = "OTHER-ORG"
        foreign = ingest_invoice(db, raw)
        foreign_id = foreign.id
        db.commit()
    for prefix in ("/api/invoices/", "/api/me/invoices/"):
        result = client.get(prefix + invoice["id"], headers=contractor).json()
        assert result["summary"] is None and result["verified_amount"] is None
        assert result["analysis"] is None and result["verification"] is None
        assert result["line_counts"] is None and result["line_verdicts"] == []
        assert all(
            x["verification"] is None and x["evidence_panel"] is None for x in result["lines"]
        )
        assert client.get(prefix + foreign_id, headers=contractor).status_code == 404
    own = client.get("/api/me/invoices?contractor_id=OTHER-ORG", headers=contractor).json()
    assert own["total"] == 1 and own["items"][0]["id"] == invoice["id"]
    assert client.get("/api/invoices?status=needs_review", headers=contractor).json()["total"] == 0
    assert client.get("/api/invoices?status=received", headers=contractor).json()["total"] == 1
    assert (
        client.get(f"/api/analyses/{card['analysis']['id']}", headers=contractor).status_code == 403
    )
    assert (
        client.get(
            f"/api/verification-runs/{card['latest_run_id']}", headers=contractor
        ).status_code
        == 403
    )
    assert client.get("/api/officer/summary", headers=contractor).status_code == 403
    other = client.post(
        "/api/auth/sign-in", json={"username": "other", "password": "a-test-password-only"}
    ).json()
    other_headers = {"Authorization": "Bearer " + other["access_token"]}
    assert client.get("/api/me/invoices", headers=other_headers).json()["total"] == 1
    assert client.get("/api/me/invoices/" + invoice["id"], headers=other_headers).status_code == 404
    assert client.get("/api/invoices", headers=officer).json()["total"] == 2


def test_results_released_after_decision_and_accept_language_is_presentation_only(frontend):
    app, client, officer, contractor, _invoice = frontend
    invoice = approved(frontend)
    with app.state.sessions() as db:
        before = deepcopy(db.get(VerificationRun, invoice["latest_run_id"]).result)
    el = client.get(
        f"/api/me/invoices/{invoice['id']}", headers=contractor | {"Accept-Language": "el-GR"}
    )
    en = client.get(
        f"/api/me/invoices/{invoice['id']}", headers=contractor | {"Accept-Language": "en"}
    )
    assert el.headers["content-language"] == "el" and "Accept-Language" in el.headers["vary"]
    assert "Επιβεβαιώθηκαν" in el.json()["summary"]
    assert "verified" in en.json()["summary"]
    assert el.json()["verified_amount"] == en.json()["verified_amount"] == "680.00"
    assert (
        el.json()["lines"][0]["verification"]["reason"]
        != en.json()["lines"][0]["verification"]["reason"]
    )
    assert en.json()["verification_withheld"] is False
    with app.state.sessions() as db:
        assert db.get(VerificationRun, invoice["latest_run_id"]).result == before
    error = client.get("/not-a-route", headers={"Accept-Language": "el"})
    assert error.status_code == 404 and error.json()["error"]["message"] == "Ο πόρος δεν βρέθηκε."


def test_server_aggregates_workspace_and_public_months(frontend):
    _app, client, officer, _contractor, _invoice = frontend
    invoice = approved(frontend)
    month = invoice["period"]["end_date"][:7]
    result = client.get("/api/officer/summary", headers=officer, params={"month": month}).json()
    assert result["totals"] == {
        "invoiced": "850.00",
        "confirmed": "680.00",
        "not_confirmed": "85.00",
        "no_data": "85.00",
        "rejected": "0.00",
        "undecided": "0.00",
        "unverified": "170.00",
    }
    workspace = client.get("/api/workspace", headers=officer).json()
    assert workspace["municipality"]["name"] and workspace["contractor"]["name"]
    assert (
        workspace["synced_at"].endswith("Z") and workspace["city_status"]["observed_devices"] == 10
    )
    assert client.get("/api/public/months").json()["months"] == []
    assert (
        client.post(
            f"/api/invoices/{invoice['id']}/pay",
            headers=officer | {"Idempotency-Key": "frontend-public-pay"},
            json={"version": invoice["version"]},
        ).status_code
        == 200
    )
    public = client.get("/api/public/summary").json()
    assert public["paid"] == "680.00" and public["confirmed"] == "680.00"
    assert public["not_confirmed"] == public["no_data"] == "85.00"
    assert public["unverified"] == public["not_approved"] == "170.00"
    assert len(public["months"]) == 1 and len(public["recent_payments"]) == 1
    text = json.dumps(public)
    for private in ("17852948P", "11496656Q", "decision_note", "evidence", "advance_reference"):
        assert private not in text
    assert client.get("/api/public/summary?month=2026-13").status_code == 422


def test_advance_math_full_repayment_and_idempotency(frontend):
    app, client, officer, contractor, _invoice = frontend
    invoice, accepted_operation = accepted(frontend)
    offer_id = invoice["financing"]["id"]
    response = client.post(
        f"/api/financing/{offer_id}/accept",
        headers=contractor | {"Idempotency-Key": "frontend-advance"},
        json={"version": invoice["version"]},
    )
    assert response.json()["id"] == accepted_operation["id"]
    assert (
        client.post(
            f"/api/financing/{offer_id}/accept",
            headers=contractor | {"Idempotency-Key": "frontend-second-advance"},
            json={"version": invoice["version"]},
        ).status_code
        == 409
    )
    offer = client.get(f"/api/financing/{offer_id}", headers=contractor).json()
    assert {
        k: offer[k]
        for k in ("financed", "advance", "fee", "net_today", "reserve", "contractor_total")
    } == {
        "financed": "680.00",
        "advance": "646.00",
        "fee": "6.80",
        "net_today": "639.20",
        "reserve": "34.00",
        "contractor_total": "673.20",
    }
    assert offer["status"] == "paid" and offer["remainder_released"] == "0.00"
    pay = client.post(
        f"/api/invoices/{invoice['id']}/pay",
        headers=officer | {"Idempotency-Key": "frontend-repay"},
        json={"version": invoice["version"]},
    )
    assert pay.status_code == 200
    card = client.get(f"/api/invoices/{invoice['id']}", headers=officer).json()
    assert card["payments"][0]["payee"] == "bank" and card["paid_amount"] == "680.00"
    assert card["outstanding_amount"] == "170.00" and card["financing"]["status"] == "repaid"
    assert (
        card["financing"]["remainder_released"] == "34.00"
        and card["financing"]["reserve_released"] is True
    )
    run_cycle(app)
    with app.state.sessions() as db:
        rows = list(
            db.scalars(select(FinancingTransfer).where(FinancingTransfer.offer_id == offer_id))
        )
        assert sorted(x.kind for x in rows) == ["advance", "repayment", "reserve_release"]
        assert (
            sum(x.amount_cents for x in rows if x.kind in {"advance", "reserve_release"}) == 67320
        )


def test_partial_repayment_does_not_release_reserve_early(frontend):
    _app, client, officer, _contractor, _invoice = frontend
    invoice, _op = accepted(frontend)
    path = f"/api/invoices/{invoice['id']}/pay"
    assert (
        client.post(
            path,
            headers=officer | {"Idempotency-Key": "frontend-partial-bank"},
            json={"version": invoice["version"], "amount": "100.00"},
        ).status_code
        == 200
    )
    offer = client.get(f"/api/invoices/{invoice['id']}", headers=officer).json()["financing"]
    assert (
        offer["status"] == "paid"
        and offer["repaid_amount"] == "100.00"
        and offer["remainder_released"] == "0.00"
    )
    assert (
        client.post(
            path,
            headers=officer | {"Idempotency-Key": "frontend-rest-bank"},
            json={"version": invoice["version"]},
        ).status_code
        == 200
    )
    offer = client.get(f"/api/invoices/{invoice['id']}", headers=officer).json()["financing"]
    assert offer["status"] == "repaid" and offer["remainder_released"] == "34.00"


def test_financing_uses_minimum_and_routes_unfinanced_remainder_to_contractor(frontend):
    _app, client, officer, _contractor, _invoice = frontend
    invoice, _op = accepted(frontend, amount="850.00")
    path = f"/api/invoices/{invoice['id']}/pay"
    assert (
        client.post(
            path,
            headers=officer | {"Idempotency-Key": "frontend-financed-tranche"},
            json={"version": invoice["version"]},
        ).status_code
        == 200
    )
    first = client.get(f"/api/invoices/{invoice['id']}", headers=officer).json()
    assert first["paid_amount"] == "680.00" and first["approved_remaining"] == "170.00"
    assert (
        client.post(
            path,
            headers=officer | {"Idempotency-Key": "frontend-unfinanced-tranche"},
            json={"version": invoice["version"]},
        ).status_code
        == 200
    )
    final = client.get(f"/api/invoices/{invoice['id']}", headers=officer).json()
    assert final["paid_amount"] == "850.00" and {p["payee"] for p in final["payments"]} == {
        "bank",
        "contractor",
    }


def test_concurrent_advance_accept_creates_one_transfer(frontend):
    app, client, _o, contractor, _i = frontend
    invoice = approved(frontend)
    path = f"/api/financing/{invoice['financing']['id']}/accept"

    def accept(n):
        return client.post(
            path,
            headers=contractor | {"Idempotency-Key": f"concurrent-advance-{n}"},
            json={"version": invoice["version"]},
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        responses = list(pool.map(accept, range(2)))
    assert sorted(r.status_code for r in responses) == [200, 409]
    with app.state.sessions() as db:
        assert (
            len(
                list(
                    db.scalars(select(FinancingTransfer).where(FinancingTransfer.kind == "advance"))
                )
            )
            == 1
        )


def test_interrupted_demo_advance_recovers_without_second_payment(frontend, monkeypatch):
    app, client, _officer, contractor, _invoice = frontend
    invoice = approved(frontend)
    original = app.state.financing.finish_demo_advance
    monkeypatch.setattr(app.state.financing, "finish_demo_advance", lambda _: None)
    response = client.post(
        f"/api/financing/{invoice['financing']['id']}/accept",
        headers=contractor | {"Idempotency-Key": "recover-demo-advance"},
        json={"version": invoice["version"]},
    )
    assert response.status_code == 202 and response.json()["status"] == "sending"
    monkeypatch.setattr(app.state.financing, "finish_demo_advance", original)
    app.state.financing.recover_demo()
    app.state.financing.recover_demo()
    with app.state.sessions() as db:
        assert db.get(FinancingOffer, invoice["financing"]["id"]).status == "paid"
        assert len(list(db.scalars(select(FinancingTransfer)))) == 1


def test_live_factoring_execution_is_not_faked(frontend):
    app, client, _officer, contractor, _invoice = frontend
    invoice = approved(frontend)
    app.state.settings.financing_executor = "disabled"
    response = client.post(
        f"/api/financing/{invoice['financing']['id']}/accept",
        headers=contractor | {"Idempotency-Key": "no-live-advance"},
        json={"version": invoice["version"]},
    )
    assert (
        response.status_code == 503 and response.json()["error"]["code"] == "financing_unavailable"
    )
    with app.state.sessions() as db:
        assert list(db.scalars(select(FinancingTransfer))) == []


def test_foreign_financing_and_operation_are_not_disclosed(frontend):
    _app, client, _officer, _contractor, _invoice = frontend
    invoice, operation = accepted(frontend)
    other = client.post(
        "/api/auth/sign-in", json={"username": "other", "password": "a-test-password-only"}
    ).json()
    headers = {"Authorization": "Bearer " + other["access_token"]}
    offer_path = f"/api/financing/{invoice['financing']['id']}"
    assert client.get(offer_path, headers=headers).status_code == 404
    assert (
        client.post(
            offer_path + "/accept",
            headers=headers | {"Idempotency-Key": "foreign-advance"},
            json={"version": invoice["version"]},
        ).status_code
        == 404
    )
    assert client.get(f"/api/operations/{operation['id']}", headers=headers).status_code == 404


def test_paid_invoice_cannot_accept_an_old_offer_or_pay_twice(frontend):
    _app, client, officer, contractor, _invoice = frontend
    invoice = approved(frontend)
    path = f"/api/invoices/{invoice['id']}/pay"
    body = {"version": invoice["version"]}
    first = client.post(path, headers=officer | {"Idempotency-Key": "no-financing-pay"}, json=body)
    assert first.status_code == 200
    offer_path = f"/api/financing/{invoice['financing']['id']}"
    assert client.get(offer_path, headers=contractor).json()["can_accept"] is False
    assert (
        client.post(
            offer_path + "/accept",
            headers=contractor | {"Idempotency-Key": "paid-advance"},
            json=body,
        ).status_code
        == 409
    )
    repeat = client.post(path, headers=officer | {"Idempotency-Key": "no-financing-pay"}, json=body)
    assert repeat.json()["id"] == first.json()["id"]
    duplicate = client.post(
        path, headers=officer | {"Idempotency-Key": "second-full-pay"}, json=body
    )
    assert duplicate.status_code == 409 and duplicate.json()["error"]["code"] == "already_paid"


def test_legacy_publication_does_not_turn_missing_verdict_split_into_failed_work(frontend):
    app, client, officer, _contractor, _invoice = frontend
    invoice = approved(frontend)
    assert (
        client.post(
            f"/api/invoices/{invoice['id']}/pay",
            headers=officer | {"Idempotency-Key": "legacy-public-pay"},
            json={"version": invoice["version"]},
        ).status_code
        == 200
    )
    with app.state.sessions() as db:
        publication = db.scalar(select(InvoicePublication))
        publication.snapshot = {
            key: value
            for key, value in publication.snapshot.items()
            if key not in {"not_confirmed_amount", "no_data_amount"}
        }
        db.commit()
    result = client.get("/api/public/summary").json()
    assert result["confirmed"] == "680.00" and result["unverified"] == "170.00"
    assert result["not_confirmed"] == result["no_data"] == "0.00"


def test_unexpected_errors_are_sanitized_localized_and_readable_by_frontend(frontend, monkeypatch):
    app, _client, officer, _contractor, _invoice = frontend

    def broken_view(*args, **kwargs):
        raise RuntimeError("private-provider-secret-should-not-leak")

    monkeypatch.setattr(app.state.presenter, "view", broken_view)
    with TestClient(app, raise_server_exceptions=False) as client:
        result = client.get(
            "/api/invoices",
            headers=officer
            | {
                "Origin": "http://localhost:3000",
                "Accept-Language": "el",
            },
        )
    assert result.status_code == 500
    assert result.headers["access-control-allow-origin"] == "http://localhost:3000"
    assert (
        result.headers["content-language"] == "el" and result.headers["cache-control"] == "no-store"
    )
    assert result.json()["error"]["message"] == "Παρουσιάστηκε εσωτερικό σφάλμα."
    assert "private-provider-secret" not in result.text


@pytest.mark.parametrize("flag", ["demo_auth_enabled", "financing_executor"])
def test_production_rejects_explicit_demo_capabilities(flag):
    with pytest.raises(ValueError, match="isolated development demo"):
        Settings(
            environment="production",
            **{flag: True if flag == "demo_auth_enabled" else "demo"},
            _env_file=None,
        )


@pytest.mark.parametrize("amount", [680.1, 680, True])
def test_money_requests_reject_json_numbers(frontend, amount):
    _app, client, officer, _contractor, invoice = frontend
    response = client.post(
        f"/api/invoices/{invoice['id']}/approve",
        headers=officer | {"Idempotency-Key": "no-money-floats"},
        json={"version": invoice["version"], "amount": amount},
    )
    assert response.status_code == 422


def test_demo_routes_absent_in_production_and_reset_does_not_revoke_sessions(
    frontend, tmp_path, users
):
    _app, client, officer, _contractor, _invoice = frontend
    assert client.post("/api/demo/reset", headers=officer).status_code == 200
    assert client.get("/api/auth/session", headers=officer).status_code == 200
    production = create_app(
        Settings(
            database_url=f"sqlite:///{tmp_path / 'production.db'}",
            environment="production",
            officer_api_key="production-officer-test-key-12345",
            contractor_api_key="production-contractor-test-key-12345",
            service_api_key="production-service-test-key-12345",
            auth_users_json=users,
            _env_file=None,
        )
    )
    with TestClient(production) as p:
        assert "/api/demo/sign-in" not in p.app.openapi()["paths"]
        assert "/api/demo/reset" not in p.app.openapi()["paths"]
        assert p.post("/api/demo/sign-in", json={"role": "officer"}).status_code == 404
        assert p.post("/api/demo/reset").status_code == 404


def test_demo_reset_refuses_non_synthetic_history(frontend):
    app, client, officer, _c, invoice = frontend
    with app.state.sessions() as db:
        item = db.get(Invoice, invoice["id"])
        item.raw = {**item.raw, "origin": "real_jinius"}
        db.commit()
    response = client.post("/api/demo/reset", headers=officer)
    assert response.status_code == 409
    with app.state.sessions() as db:
        assert db.get(Invoice, invoice["id"]) is not None


def test_evidence_nights_use_local_windows_and_never_invent_watts_or_sla():
    invoice = SimpleNamespace(period_start=date(2026, 11, 21), period_end=date(2026, 11, 21))

    def ts(value):
        return int(datetime.fromisoformat(value).timestamp() * 1000)

    data = {
        "device": {"type": "Lighting"},
        "captured_at": "2026-11-22T06:00:00+00:00",
        "history_complete": True,
        "latest": {},
        "freshness": {},
        "history": [
            {"key": "last_lamp_status", "ts": ts("2026-11-21T10:00:00+00:00"), "value": "True"},
            {"key": "last_lamp_status", "ts": ts("2026-11-21T18:00:00+00:00"), "value": "False"},
        ],
    }
    panel = evidence_panel(invoice, [SimpleNamespace(id="saved-evidence", data=data)])
    assert len(panel["nights"]) == 1
    assert panel["nights"][0]["night"] == "2026-11-21" and panel["nights"][0]["state"] == "dark"
    assert panel["nights"][0]["sample_count"] == 1 and panel["nights"][0]["watts"] is None
    assert panel["sla_used"] is None and panel["platform_state"] == "unknown"
    data["device"]["type"] = "Camera"
    data["history"] = [
        {"key": "connectionState", "ts": ts("2026-11-21T18:00:00+00:00"), "value": "CONNECTED"}
    ]
    panel = evidence_panel(invoice, [SimpleNamespace(id="camera-evidence", data=data)])
    assert (
        panel["days"][0]["state"] == "online"
        and panel["sla_used"] is None
        and panel["rule_supported"] is False
    )


def test_bin_panels_require_pickup_proof_and_ignore_future_observations():
    invoice = SimpleNamespace(period_start=date(2026, 11, 21), period_end=date(2026, 11, 21))
    at = int(datetime.fromisoformat("2026-11-21T03:00:00+00:00").timestamp() * 1000)
    future = at + 15 * 3600 * 1000
    history = (
        [
            {"key": key, "ts": at, "value": value}
            for key, value in (
                ("pickup_time", at),
                ("level_before_pickup", 73),
                ("level_after_pickup", 8),
            )
        ]
        + [
            {"key": key, "ts": future, "value": value}
            for key, value in (
                ("pickup_time", future),
                ("level_before_pickup", 60),
                ("level_after_pickup", 5),
            )
        ]
        + [
            {"key": "level", "ts": at - 3600 * 1000, "value": 73},
            {"key": "level", "ts": at, "value": 8},
            {"key": "level", "ts": at + 3600 * 1000, "value": 1},
            {"key": "level", "ts": future, "value": 5},
        ]
    )
    data = {
        "device": {"type": "Wastebin"},
        "captured_at": "2026-11-21T12:00:00+00:00",
        "history": history,
        "latest": {},
        "freshness": {},
        "history_complete": True,
    }
    panel = evidence_panel(invoice, [SimpleNamespace(id="bin-proof", data=data)])
    assert panel["pickups"] == [
        {"ts": "2026-11-21T03:00:00+00:00", "level_before": "73", "level_after": "8"}
    ]
    assert [point["level"] for point in panel["fill_series"]] == ["73", "8", "1"]
