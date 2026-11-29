"""Exercise the frontend contract with in-memory synthetic providers; optionally export fixtures."""

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from fastapi.testclient import TestClient  # noqa: E402

from backend.config import Settings  # noqa: E402
from backend.main import create_app  # noqa: E402


def run_smoke():
    settings = Settings(
        database_url="sqlite:///:memory:",
        mode="demo",
        smart_city_mode="demo",
        payment_executor="jinius",
        boc_mode="disabled",
        agent_llm_enabled=False,
        agent_auto_analyze=True,
        environment="development",
        demo_auth_enabled=True,
        auth_users_json="[]",
        financing_executor="demo",
        officer_api_key="demo-officer-key",
        contractor_api_key="demo-contractor-key",
        service_api_key="demo-service-key",
        contractor_tin="17852948P",
        municipality_tin="11496656Q",
        _env_file=None,
    )
    app = create_app(settings)
    checks = []
    fixtures = {"origin": "synthetic_demo", "api_version": app.version}
    with TestClient(app) as client:
        officer = {
            "Authorization": "Bearer "
            + client.post("/api/demo/sign-in", json={"role": "officer"}).json()["access_token"]
        }
        contractor = {
            "Authorization": "Bearer "
            + client.post("/api/demo/sign-in", json={"role": "contractor"}).json()["access_token"]
        }

        def request(method, path, *, expected=200, headers=None, **kwargs):
            response = client.request(
                method, path, headers=officer if headers is None else headers, **kwargs
            )
            if response.status_code != expected:
                raise RuntimeError(
                    f"{method} {path}: expected {expected}, got {response.status_code}: {response.text}"
                )
            checks.append(f"{method} {path}: {expected}")
            return response.json()

        request("GET", "/health", headers={})
        fixtures["unauthorized"] = request("GET", "/api/invoices", headers={}, expected=401)
        request("POST", "/api/sync/jinius")
        fixtures["received"] = request("GET", "/api/invoices")
        invoice_id = fixtures["received"]["items"][0]["id"]
        card_path = f"/api/invoices/{invoice_id}"
        initial = request("GET", card_path)
        assert initial["verified_amount"] is None and initial["paid_amount"] == "0.00"
        fixtures["analysis_accepted"] = request(
            "POST",
            card_path + "/analyze",
            expected=202,
            json={"version": initial["version"], "force": False},
        )
        job = fixtures["analysis_accepted"]
        analysis = request("GET", f"/api/analyses/{job['id']}")
        assert analysis["status"] == "completed"
        fixtures["invoice"] = request("GET", card_path)
        invoice = fixtures["invoice"]
        assert invoice["verified_amount"] == "680.00" and invoice["status"] == "needs_review"
        hidden = request("GET", "/api/me/invoices/" + invoice_id, headers=contractor)
        assert hidden["summary"] is None and hidden["verified_amount"] is None
        fixtures["contractor_before_decision"] = hidden
        fixtures["workspace"] = request("GET", "/api/workspace")
        fixtures["officer_summary"] = request("GET", "/api/officer/summary")
        fixtures["session"] = request("GET", "/api/auth/session")
        fixtures["validation_error"] = request(
            "POST",
            card_path + "/approve",
            expected=422,
            headers=officer | {"Idempotency-Key": "frontend-smoke-invalid"},
            json={},
        )
        fixtures["approval"] = request(
            "POST",
            card_path + "/approve",
            headers=officer | {"Idempotency-Key": "frontend-smoke-approve"},
            json={"version": invoice["version"], "amount": "680.00"},
        )
        assert fixtures["approval"]["status"] == "succeeded"
        approved = request("GET", card_path)
        assert approved["paid_amount"] == "0.00"  # Approval never pays.
        fixtures["approved"] = request("GET", "/api/invoices")
        fixtures["payment"] = request(
            "POST",
            card_path + "/pay",
            headers=officer | {"Idempotency-Key": "frontend-smoke-pay"},
            json={"version": approved["version"]},
        )
        repeated = request(
            "POST",
            card_path + "/pay",
            headers=officer | {"Idempotency-Key": "frontend-smoke-pay"},
            json={"version": approved["version"]},
        )
        assert repeated["id"] == fixtures["payment"]["id"]
        paid = request("GET", card_path, headers=contractor)
        assert paid["status"] == "partially_paid" and paid["paid_amount"] == "680.00"
        assert paid["outstanding_amount"] == "170.00" and paid["approved_settled"] is True
        fixtures["partially_paid"] = request("GET", "/api/invoices")
        fixtures["public_spending"] = request("GET", "/api/public/invoices", headers={})
        fixtures["public_summary"] = request("GET", "/api/public/summary", headers={})
        fixtures["public_months"] = request("GET", "/api/public/months", headers={})
        fixtures["city_devices"] = request("GET", "/api/city/devices")
        fixtures["own_city_devices"] = request("GET", "/api/city/devices", headers=contractor)
        assert fixtures["public_spending"]["items"][0]["paid_amount"] == "680.00"
        # A second independent synthetic scenario supplies the factoring panels.
        request("POST", "/api/demo/reset")
        fresh = request("GET", "/api/invoices")["items"][0]
        fresh_path = f"/api/invoices/{fresh['id']}"
        request(
            "POST",
            fresh_path + "/analyze",
            expected=202,
            json={"version": fresh["version"], "force": False},
        )
        request(
            "POST",
            fresh_path + "/approve",
            headers=officer | {"Idempotency-Key": "factoring-smoke-approve"},
            json={"version": fresh["version"]},
        )
        offer = request("GET", "/api/me/invoices/" + fresh["id"] + "/financing", headers=contractor)
        fixtures["financing_offered"] = offer
        assert offer["can_accept"] is True and offer["net_today"] == "639.20"
        offer_path = "/api/financing/" + offer["id"]
        fixtures["advance"] = request(
            "POST",
            offer_path + "/accept",
            headers=contractor | {"Idempotency-Key": "factoring-smoke-accept"},
            json={"version": fresh["version"]},
        )
        fixtures["financing_paid"] = request("GET", offer_path, headers=contractor)
        assert fixtures["financing_paid"]["status"] == "paid"
        assert request("GET", fresh_path)["paid_amount"] == "0.00"
        request(
            "POST",
            fresh_path + "/pay",
            headers=officer | {"Idempotency-Key": "factoring-smoke-repay"},
            json={"version": fresh["version"]},
        )
        fixtures["financing_repaid"] = request("GET", offer_path, headers=contractor)
        assert fixtures["financing_repaid"]["status"] == "repaid"
        assert fixtures["financing_repaid"]["remainder_released"] == "34.00"
        for origin in ("http://localhost:3000", "http://127.0.0.1:3000"):
            response = client.options(
                "/api/invoices",
                headers={
                    "Origin": origin,
                    "Access-Control-Request-Method": "POST",
                    "Access-Control-Request-Headers": "authorization,accept-language,idempotency-key,content-type",
                },
            )
            assert response.status_code == 200
            assert response.headers["access-control-allow-origin"] == origin
    return fixtures, checks


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output", type=Path, help="Write synthetic response fixtures to this file"
    )
    args = parser.parse_args()
    payload, checks = run_smoke()
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    print(
        json.dumps(
            {
                "origin": "synthetic_demo",
                "checks": len(checks),
                "verified_amount": payload["invoice"]["verified_amount"],
                "paid_amount": payload["partially_paid"]["items"][0]["paid_amount"],
                "outstanding_amount": payload["partially_paid"]["items"][0]["outstanding_amount"],
            }
        )
    )
