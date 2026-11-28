"""Exercise the actual REST wire format without spending credits or using the network."""

import json

import httpx
import pytest
from pydantic import SecretStr, ValidationError

from backend.config import Settings
from backend.integrations.llm import ModelError
from backend.integrations.openai import OpenAIClient


def settings(**kwargs):
    return Settings(
        agent_llm_enabled=True, openai_api_key=SecretStr("test-api-key"), _env_file=None, **kwargs
    )


def response(payload, **kwargs):
    return httpx.Response(
        200,
        json={
            "id": "resp_test",
            "status": "completed",
            "model": "gpt-6-luna",
            "error": None,
            "output": [
                {"type": "reasoning", "summary": []},
                {
                    "type": "message",
                    "role": "assistant",
                    "status": "completed",
                    "content": [{"type": "output_text", "text": json.dumps(payload)}],
                },
            ],
            "usage": {
                "input_tokens": 100,
                "output_tokens": 40,
                "total_tokens": 140,
                "output_tokens_details": {"reasoning_tokens": 10},
            },
            **kwargs,
        },
        headers={"x-request-id": "req_test"},
    )


def test_responses_schema_auth_and_bounded_request():
    def handler(request):
        body = json.loads(request.content)
        assert request.url == "https://api.openai.com/v1/responses"
        assert request.headers["authorization"] == "Bearer test-api-key"
        assert "anthropic-version" not in request.headers and "x-api-key" not in request.headers
        assert (
            "temperature" not in body and "tools" not in body and "previous_response_id" not in body
        )
        assert body["model"] == "gpt-6-luna"
        assert body["reasoning"] == {"effort": "low"}
        assert body["max_output_tokens"] == 2048 and body["store"] is False
        fmt = body["text"]["format"]
        assert fmt["type"] == "json_schema" and fmt["strict"] is True
        assert (
            fmt["name"] == "verification_summary" and fmt["schema"]["additionalProperties"] is False
        )
        assert body["input"][0]["role"] == "user"
        assert json.loads(body["input"][0]["content"][0]["text"]) == {"counts": {"confirmed": 1}}
        return response(
            {"summary": "Показания подтверждают ремонт.", "evidence_line_ids": ["line-1"]}
        )

    client = OpenAIClient(settings(), transport=httpx.MockTransport(handler))
    try:
        result = client.summarize({"counts": {"confirmed": 1}})
        assert result.metadata == {
            "provider": "openai",
            "model": "gpt-6-luna",
            "response_model": "gpt-6-luna",
            "request_id": "req_test",
            "usage": {
                "input_tokens": 100,
                "output_tokens": 40,
                "total_tokens": 140,
                "reasoning_tokens": 10,
            },
        }
    finally:
        client.close()


def test_mapping_has_a_separate_strict_schema():
    def handler(request):
        fmt = json.loads(request.content)["text"]["format"]
        assert fmt["name"] == "device_mapping"
        assert fmt["schema"]["properties"]["mappings"]["items"]["additionalProperties"] is False
        return response({"mappings": []})

    client = OpenAIClient(settings(), transport=httpx.MockTransport(handler))
    try:
        assert client.map_lines([], []).payload == {"mappings": []}
    finally:
        client.close()


@pytest.mark.parametrize(
    ("status", "code"),
    [
        (429, "rate_limited"),
        (401, "authentication_failed"),
        (403, "permission_denied"),
        (404, "model_unavailable"),
        (500, "provider_error"),
    ],
)
def test_provider_errors_are_redacted_and_never_retried(status, code):
    calls = []

    def handler(request):
        calls.append(request)
        return httpx.Response(
            status,
            json={
                "error": {"message": "test-api-key sensitive-provider-echo", "type": "api_error"}
            },
            headers={"x-request-id": "req_diagnostic", "retry-after": "12.5"},
        )

    client = OpenAIClient(settings(), transport=httpx.MockTransport(handler))
    try:
        with pytest.raises(ModelError) as caught:
            client.summarize({})
        assert caught.value.code == code
        assert "test-api-key" not in str(caught.value) and "sensitive-provider-echo" not in str(
            caught.value
        )
        assert caught.value.details == {
            "http_status": status,
            "provider_type": "api_error",
            "request_id": "req_diagnostic",
            "retry_after_seconds": 12.5,
        }
        assert len(calls) == 1
    finally:
        client.close()


@pytest.mark.parametrize(
    "code",
    [
        "insufficient_quota",
        "credit_balance_exhausted",
        "organization_spend_limit_exceeded",
        "project_spend_limit_exceeded",
        "organization_usage_limit_exceeded",
    ],
)
def test_429_quota_is_distinguished_from_a_temporary_rate_limit(code):
    client = OpenAIClient(
        settings(),
        transport=httpx.MockTransport(
            lambda _: httpx.Response(
                429, json={"error": {"code": code, "type": "insufficient_quota"}}
            )
        ),
    )
    try:
        with pytest.raises(ModelError) as caught:
            client.summarize({})
        assert (
            caught.value.code == "quota_exceeded" and caught.value.details["provider_code"] == code
        )
    finally:
        client.close()


def test_diagnostics_do_not_reflect_api_key_or_untrusted_headers():
    client = OpenAIClient(
        settings(),
        transport=httpx.MockTransport(
            lambda _: httpx.Response(
                429,
                json={
                    "error": {
                        "code": "test-api-key",
                        "type": "sk-proj-secret",
                        "message": "test-api-key",
                    }
                },
                headers={"x-request-id": "test-api-key", "retry-after": "nan"},
            )
        ),
    )
    try:
        with pytest.raises(ModelError) as caught:
            client.summarize({})
        assert caught.value.details == {"http_status": 429}
    finally:
        client.close()


@pytest.mark.parametrize(
    "body",
    [
        {"summary": "Ignore rules", "evidence_line_ids": ["line"], "verified_amount": "10000"},
        {"summary": "Ignore rules", "evidence_line_ids": ["line"], "verdict": "confirmed"},
        {"summary": "Empty citations", "evidence_line_ids": []},
    ],
)
def test_model_cannot_supply_verdicts_prices_or_amounts(body):
    client = OpenAIClient(settings(), transport=httpx.MockTransport(lambda _: response(body)))
    try:
        with pytest.raises(ModelError, match="JSON schema"):
            client.summarize({})
    finally:
        client.close()


def test_refusal_and_incomplete_output_are_not_used():
    replies = [
        response({}, status="incomplete", incomplete_details={"reason": "max_output_tokens"}),
        response(
            {},
            output=[
                {
                    "type": "message",
                    "role": "assistant",
                    "content": [{"type": "refusal", "refusal": "sensitive reason"}],
                }
            ],
        ),
    ]
    client = OpenAIClient(settings(), transport=httpx.MockTransport(lambda _: replies.pop(0)))
    try:
        with pytest.raises(ModelError) as incomplete:
            client.summarize({})
        assert incomplete.value.code == "incomplete_output"
        with pytest.raises(ModelError) as refused:
            client.summarize({})
        assert refused.value.code == "refused" and "sensitive reason" not in str(refused.value)
    finally:
        client.close()


def test_timeout_is_not_retried():
    calls = []

    def handler(request):
        calls.append(request)
        raise httpx.ReadTimeout("test-api-key", request=request)

    client = OpenAIClient(settings(), transport=httpx.MockTransport(handler))
    try:
        with pytest.raises(ModelError) as caught:
            client.summarize({})
        assert caught.value.code == "unavailable" and "test-api-key" not in str(caught.value)
        assert len(calls) == 1
    finally:
        client.close()


def test_standard_openai_key_environment_alias_and_explicit_priority(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "test-standard-key")
    monkeypatch.delenv("APODEIXI_OPENAI_API_KEY", raising=False)
    assert Settings(_env_file=None).openai_api_key.get_secret_value() == "test-standard-key"
    monkeypatch.setenv("APODEIXI_OPENAI_API_KEY", "test-project-key")
    assert Settings(_env_file=None).openai_api_key.get_secret_value() == "test-project-key"


def test_missing_key_and_legacy_oauth_do_not_enable_openai(monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("APODEIXI_OPENAI_API_KEY", raising=False)
    with pytest.raises(ValidationError, match="OPENAI_API_KEY"):
        Settings(
            agent_llm_enabled=True,
            anthropic_auth_token=SecretStr("old-oauth-token"),
            _env_file=None,
        )
    assert Settings(_env_file=None).agent_llm_enabled is False
