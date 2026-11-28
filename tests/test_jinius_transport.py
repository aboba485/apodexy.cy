from collections import Counter

import httpx
import pytest

from backend.config import Settings
from backend.errors import DomainError, UpstreamError
from backend.integrations.demo import demo_invoice
from backend.integrations.jinius import JiniusClient
from backend.normalization import cents, normalize_invoice, normalize_payment


def client_for(handler):
    settings = Settings(
        jinius_contractor_client_id="contractor-id",
        jinius_contractor_client_secret="contractor-secret",
        jinius_municipality_client_id="municipality-id",
        jinius_municipality_client_secret="municipality-secret",
        _env_file=None,
    )
    return JiniusClient(settings, httpx.Client(transport=httpx.MockTransport(handler)))


def test_tokens_are_separate_and_cached_for_both_entities():
    calls = []

    def handle(request):
        calls.append(request)
        if request.url.path == "/oauth/token":
            role = "contractor" if b"contractor-id" in request.content else "municipality"
            assert request.headers["content-type"].startswith("application/x-www-form-urlencoded")
            return httpx.Response(200, json={"access_token": f"{role}-token", "expires_in": 300})
        role = "contractor" if request.method == "POST" else "municipality"
        assert request.headers["authorization"] == f"Bearer {role}-token"
        return httpx.Response(200, json=demo_invoice())

    client = client_for(handle)
    client.create_invoice(demo_invoice())
    client.get_invoice("one")
    client.get_invoice("two")
    assert Counter(req.url.path for req in calls)["/oauth/token"] == 2
    client.close()


def test_unauthorized_token_refreshes_once():
    tokens = gets = 0

    def handle(request):
        nonlocal tokens, gets
        if request.url.path == "/oauth/token":
            tokens += 1
            return httpx.Response(200, json={"access_token": f"token-{tokens}", "expires_in": 300})
        gets += 1
        return httpx.Response(401) if gets == 1 else httpx.Response(200, json=demo_invoice())

    client = client_for(handle)
    assert client.get_invoice("one")["id"]
    assert (tokens, gets) == (2, 2)


def test_timed_out_financial_post_is_never_retried():
    writes = 0

    def handle(request):
        nonlocal writes
        if request.url.path == "/oauth/token":
            return httpx.Response(200, json={"access_token": "token", "expires_in": 300})
        writes += 1
        raise httpx.ReadTimeout("timeout", request=request)

    client = client_for(handle)
    with pytest.raises(UpstreamError) as error:
        client.pay("invoice/with space", "680.00")
    assert error.value.ambiguous
    assert writes == 1


@pytest.mark.parametrize(
    ("status", "ambiguous"), [(400, False), (403, False), (500, True), (503, True)]
)
def test_http_failures_distinguish_rejection_from_unknown(status, ambiguous):
    def handle(request):
        if request.url.path == "/oauth/token":
            return httpx.Response(200, json={"access_token": "token", "expires_in": 300})
        return httpx.Response(status)

    with pytest.raises(UpstreamError) as error:
        client_for(handle).pay("invoice", "680.00")
    assert error.value.ambiguous is ambiguous


def test_paginated_payables_are_all_read_and_query_uses_handoff_fields():
    paths = []

    def handle(request):
        if request.url.path == "/oauth/token":
            return httpx.Response(200, json={"access_token": "token", "expires_in": 300})
        paths.append(str(request.url))
        if request.url.params.get("page") == "2":
            return httpx.Response(200, json={"items": [{"id": "two"}], "totalCount": 2})
        assert request.url.params["status"] == "WaitingApproval"
        assert request.url.params["modifiedAfterDate"] == "2026-11-28T00:00:00+00:00"
        return httpx.Response(
            200,
            json={"items": [{"id": "one"}], "totalCount": 2, "next": "/v3/invoices/payable?page=2"},
        )

    result = client_for(handle).list_payable("2026-11-28T00:00:00+00:00")
    assert [r["id"] for r in result] == ["one", "two"]
    assert len(paths) == 2


def test_pagination_never_forwards_token_to_another_host():
    hosts = []

    def handle(request):
        hosts.append(request.url.host)
        if request.url.path == "/oauth/token":
            return httpx.Response(200, json={"access_token": "token", "expires_in": 300})
        return httpx.Response(
            200, json={"items": [], "next": "https://other.example/v3/invoices/payable"}
        )

    with pytest.raises(UpstreamError):
        client_for(handle).list_payable()
    assert hosts == ["api.integration.platform.cy"] * 2


def test_unknown_pagination_fails_instead_of_losing_invoices():
    def handle(request):
        if request.url.path == "/oauth/token":
            return httpx.Response(200, json={"access_token": "token", "expires_in": 300})
        return httpx.Response(200, json={"items": [{"id": "one"}], "totalCount": 2})

    with pytest.raises(UpstreamError, match="pagination"):
        client_for(handle).list_payable()


def test_fingerprints_ignore_decimal_formatting_but_not_billing_changes():
    first = demo_invoice()
    second = demo_invoice()
    second["lineItems"][0]["price"] = "85.000"
    second["lineItems"][0]["quantity"] = "1.0"
    assert (
        normalize_invoice(first)["source_fingerprint"]
        == normalize_invoice(second)["source_fingerprint"]
    )
    second["lineItems"][0]["price"] = "86"
    assert (
        normalize_invoice(first)["source_fingerprint"]
        != normalize_invoice(second)["source_fingerprint"]
    )


@pytest.mark.parametrize("value", ["NaN", "Infinity", "-1", "1.001", "1e30"])
def test_invalid_money_cannot_enter_storage(value):
    with pytest.raises(DomainError):
        cents(value)


def test_full_invoice_response_cannot_be_mistaken_for_payment_receipt():
    with pytest.raises(DomainError):
        normalize_payment(demo_invoice())


def test_live_mode_refuses_demo_keys_and_missing_credentials():
    with pytest.raises(ValueError):
        Settings(mode="live", _env_file=None)


def test_payment_json_preserves_exact_decimal_amount():
    bodies = []

    def handle(request):
        if request.url.path == "/oauth/token":
            return httpx.Response(200, json={"access_token": "token", "expires_in": 300})
        bodies.append(request.content)
        assert request.headers["content-type"] == "application/json"
        return httpx.Response(200, json={})

    client_for(handle).pay("invoice", "90071992547409.91")
    assert bodies == [b'{"paymentAmount":90071992547409.91}']


@pytest.mark.parametrize("documents", [[], [{"id": "invoice-one"}]])
def test_observed_jinius_documents_page_response(documents):
    def handle(request):
        if request.url.path == "/oauth/token":
            return httpx.Response(200, json={"access_token": "token", "expires_in": 300})
        return httpx.Response(
            200,
            json={
                "documents": documents,
                "pageResponse": {"currentPage": 1, "totalPages": 1, "totalItems": len(documents)},
            },
        )

    assert client_for(handle).list_payable() == documents


def test_unverified_jinius_multi_page_protocol_does_not_silently_drop_data():
    def handle(request):
        if request.url.path == "/oauth/token":
            return httpx.Response(200, json={"access_token": "token", "expires_in": 300})
        return httpx.Response(
            200,
            json={
                "documents": [{"id": "invoice-one"}],
                "pageResponse": {"currentPage": 1, "totalPages": 2, "totalItems": 2},
            },
        )

    with pytest.raises(UpstreamError, match="pagination"):
        client_for(handle).list_payable()
