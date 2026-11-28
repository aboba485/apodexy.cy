import json

import httpx
import pytest
from pydantic import SecretStr

from backend.config import Settings
from backend.integrations.anthropic import AnthropicClient, ModelError


def settings(**kwargs):
    return Settings(
        agent_llm_enabled=True,
        anthropic_api_key=SecretStr("test-api-key"),
        _env_file=None,
        **kwargs,
    )


def response(payload, stop_reason="end_turn"):
    return httpx.Response(
        200,
        json={
            "content": [{"type": "text", "text": json.dumps(payload)}],
            "stop_reason": stop_reason,
            "usage": {"input_tokens": 100, "output_tokens": 40},
        },
        headers={"request-id": "test-request"},
    )


def test_messages_schema_auth_and_bounded_request():
    def handler(request):
        body = json.loads(request.content)
        assert request.url == "https://api.anthropic.com/v1/messages"
        assert request.headers["x-api-key"] == "test-api-key"
        assert request.headers["anthropic-version"] == "2026-10-21"
        assert "temperature" not in body and "tools" not in body
        assert body["model"] == "claude-haiku-5-5"
        assert body["output_config"]["format"]["schema"]["additionalProperties"] is False
        assert body["max_tokens"] == 1600
        return response(
            {"summary": "Показания подтверждают ремонт.", "evidence_line_ids": ["line-1"]}
        )

    with_client = AnthropicClient(settings(), transport=httpx.MockTransport(handler))
    try:
        result = with_client.summarize({"counts": {"confirmed": 1}})
        assert result.metadata["usage"] == {"input_tokens": 100, "output_tokens": 40}
        assert result.metadata["request_id"] == "test-request"
        assert result.payload["evidence_line_ids"] == ["line-1"]
    finally:
        with_client.close()


@pytest.mark.parametrize(
    ("status", "code"),
    [
        (429, "rate_limited"),
        (401, "authentication_failed"),
        (403, "authentication_failed"),
        (500, "provider_error"),
    ],
)
def test_provider_errors_are_redacted_and_never_retried(status, code):
    calls = []

    def handler(request):
        calls.append(request)
        return httpx.Response(
            status, json={"error": {"message": "test-api-key sensitive-provider-echo"}}
        )

    client = AnthropicClient(settings(), transport=httpx.MockTransport(handler))
    try:
        with pytest.raises(ModelError) as caught:
            client.summarize({})
        assert caught.value.code == code
        assert "test-api-key" not in str(caught.value)
        assert "sensitive-provider-echo" not in str(caught.value)
        assert len(calls) == 1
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
    client = AnthropicClient(settings(), transport=httpx.MockTransport(lambda _: response(body)))
    try:
        with pytest.raises(ModelError, match="JSON schema"):
            client.summarize({})
    finally:
        client.close()


def test_incomplete_json_is_not_used():
    client = AnthropicClient(
        settings(),
        transport=httpx.MockTransport(lambda _: response({"summary": "cut off"}, "max_tokens")),
    )
    try:
        with pytest.raises(ModelError):
            client.summarize({})
    finally:
        client.close()


def test_supported_bearer_does_not_impersonate_claude_code():
    config = Settings(
        agent_llm_enabled=True, anthropic_auth_token=SecretStr("test-bearer"), _env_file=None
    )

    def handler(request):
        assert request.headers["authorization"] == "Bearer test-bearer"
        assert "x-api-key" not in request.headers and "anthropic-beta" not in request.headers
        assert "claude-code" not in str(request.headers).lower()
        return response({"mappings": []})

    client = AnthropicClient(config, transport=httpx.MockTransport(handler))
    try:
        assert client.map_lines([], []).payload == {"mappings": []}
    finally:
        client.close()
