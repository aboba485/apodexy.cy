import base64
import json
from decimal import Decimal
from urllib.parse import parse_qs

import httpx
import pytest
from pydantic import SecretStr, ValidationError

from backend.config import Settings
from backend.errors import UpstreamError
from backend.integrations.boc import BocClient, encode_json


def configuration(**values):
    return Settings(
        boc_mode="sandbox",
        boc_client_id=SecretStr("test-boc-id"),
        boc_client_secret=SecretStr("test-private-secret"),
        _env_file=None,
        **values,
    )


def test_oauth_scopes_and_account_headers_match_supplied_collection():
    calls = []

    def handle(request):
        calls.append(request)
        if request.url.path.endswith("/oauth2/token"):
            form = parse_qs(request.content.decode())
            assert form["client_id"] == ["test-boc-id"]
            assert form["client_secret"] == ["test-private-secret"]
            assert form["scope"] == (
                ["UserOAuth2Security"] if "code" in form else ["TPPOAuth2Security"]
            )
            return httpx.Response(
                200,
                json={
                    "access_token": "user-private" if "code" in form else "app-private",
                    "expires_in": 3600,
                    "scope": form["scope"][0],
                },
            )
        assert request.headers["authorization"] == "Bearer app-private"
        assert request.headers["subscriptionId"] == "sub-123"
        assert request.headers["journeyId"] and request.headers["timeStamp"]
        assert "test-private-secret" not in str(request.url)
        return httpx.Response(200, json=[])

    with_client = BocClient(configuration(), transport=httpx.MockTransport(handle))
    try:
        with_client.accounts("sub-123")
        with_client.accounts("sub-123")
        assert len([r for r in calls if r.url.path.endswith("/oauth2/token")]) == 1
        assert with_client.token("one-use-code")[0] == "user-private"
        assert parse_qs(calls[-1].content.decode())["code"] == ["one-use-code"]
    finally:
        with_client.close()


def test_signed_instruction_is_exact_and_numeric_without_sample_fallback():
    instruction = {
        "debtor": {"accountId": "our-debtor"},
        "creditor": {"bankId": "OURBANK", "accountId": "our-supplier"},
        "transactionAmount": {"amount": Decimal("680.10"), "currency": "EUR"},
        "endToEndId": "our-correlation",
    }

    def handle(request):
        assert request.url.path.endswith("/jwssignverifyapi/sign")
        decoded = json.loads(request.content, parse_float=Decimal)
        assert decoded == instruction
        assert '"amount":680.10' in request.content.decode()
        assert "48193222324233" not in request.content.decode()
        payload = base64.urlsafe_b64encode(request.content).decode().rstrip("=")
        return httpx.Response(
            200,
            json={
                "payload": payload,
                "signatures": [{"protected": "header", "signature": "sandbox-signature"}],
            },
        )

    client = BocClient(configuration(), transport=httpx.MockTransport(handle))
    try:
        assert client.sign(instruction)["signatures"]
    finally:
        client.close()


def test_wrong_signer_payload_is_never_sent_as_payment():
    wrong = (
        base64.urlsafe_b64encode(b'{"transactionAmount":{"amount":30,"currency":"EUR"}}')
        .decode()
        .rstrip("=")
    )
    client = BocClient(
        configuration(),
        transport=httpx.MockTransport(
            lambda _: httpx.Response(200, json={"payload": wrong, "signatures": ["signature"]})
        ),
    )
    try:
        with pytest.raises(UpstreamError, match="exact approved instruction"):
            client.sign({"transactionAmount": {"amount": Decimal("680.00"), "currency": "EUR"}})
    finally:
        client.close()


def test_subscription_cannot_fabricate_missing_selected_accounts():
    calls = []
    client = BocClient(
        configuration(), transport=httpx.MockTransport(lambda request: calls.append(request))
    )
    try:
        with pytest.raises(UpstreamError, match="no account fallback"):
            client.activate_subscription(
                "sub-123",
                {"status": "INPROGRESS", "expirationDate": "31/12/2099", "selectedAccounts": []},
                "user-token",
            )
        assert calls == []
    finally:
        client.close()


def test_subscription_array_and_activation_preserve_bank_granted_permissions():
    consent = {
        "SubscriptionId": "sub-123",
        "status": "INPROGRESS",
        "expirationDate": "31/12/2099",
        "selectedAccounts": [{"accountId": "only-approved"}],
        "accounts": {"balance": True, "details": False},
        "payments": {"limit": 1, "amount": 85, "currency": "EUR"},
    }

    def handle(request):
        if request.method == "GET":
            assert request.headers["authorization"] == "Bearer user-token"
            return httpx.Response(200, json=[consent])
        raw = json.loads(request.content)
        assert raw["selectedAccounts"] == [{"accountId": "only-approved"}]
        assert raw["accounts"] == consent["accounts"] and raw["payments"] == consent["payments"]
        assert raw["status"] == "INPROGRESS"
        return httpx.Response(200, json={**raw, "status": "ACTV"})

    client = BocClient(configuration(), transport=httpx.MockTransport(handle))
    try:
        selected = client.get_subscription("sub-123", "user-token")
        assert client.activate_subscription("sub-123", selected, "user-token")["status"] == "ACTV"
    finally:
        client.close()


def test_payment_write_timeout_is_ambiguous_and_not_retried():
    writes = []

    def handle(request):
        if request.url.path.endswith("/oauth2/token"):
            return httpx.Response(
                200, json={"access_token": "app", "expires_in": 3600, "scope": "TPPOAuth2Security"}
            )
        writes.append(request)
        raise httpx.ReadTimeout("private data must not be exposed", request=request)

    client = BocClient(configuration(), transport=httpx.MockTransport(handle))
    try:
        with pytest.raises(UpstreamError) as caught:
            client.initiate("sub-123", {"payload": "signed"}, "operation-123")
        assert caught.value.ambiguous is True
        assert "private data" not in str(caught.value) and len(writes) == 1
    finally:
        client.close()


def test_bank_errors_never_expose_echoed_credentials():
    client = BocClient(
        configuration(),
        transport=httpx.MockTransport(
            lambda _: httpx.Response(401, json={"error": "echo test-private-secret"})
        ),
    )
    try:
        with pytest.raises(UpstreamError) as caught:
            client.token()
        assert "test-private-secret" not in str(caught.value)
    finally:
        client.close()


def test_production_or_foreign_bank_hosts_are_not_enabled():
    for address in (
        "https://apis.bankofcyprus.com/psd2",
        "http://sandbox-apis.bankofcyprus.com/psd2",
        "https://example.test/psd2",
    ):
        with pytest.raises(ValidationError):
            configuration(boc_base_url=address)
    assert json.loads(encode_json({"amount": Decimal("0.10")}))["amount"] == 0.1


def test_only_reads_refresh_an_app_token_after_401():
    tokens, reads, writes = [], [], []

    def handle(request):
        if request.url.path.endswith("/oauth2/token"):
            tokens.append(request)
            return httpx.Response(
                200,
                json={
                    "access_token": "app-token-" + str(len(tokens)),
                    "expires_in": 3600,
                    "scope": "TPPOAuth2Security",
                },
            )
        if request.method == "GET":
            reads.append(request)
            return httpx.Response(401, json={}) if len(reads) == 1 else httpx.Response(200, json=[])
        writes.append(request)
        return httpx.Response(401, json={})

    client = BocClient(configuration(), transport=httpx.MockTransport(handle))
    try:
        assert client.accounts("sub-123") == []
        assert len(tokens) == len(reads) == 2
        with pytest.raises(UpstreamError):
            client.initiate("sub-123", {"payload": "signed"}, "operation")
        assert len(writes) == 1
    finally:
        client.close()
