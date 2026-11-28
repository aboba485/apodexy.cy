"""Bounded OpenAI Responses API client. Never retries a potentially billed request.

Only schema-constrained mapping and advisory summary output is accepted. The
model cannot access tools or supply verdicts, prices or financial operations.
"""

import json
import math
import re

import httpx
from pydantic import ValidationError

from .llm import (
    MAPPING_PROMPT,
    MAPPING_SCHEMA,
    SUMMARY_PROMPT,
    SUMMARY_SCHEMA,
    MappingOutput,
    ModelError,
    ModelResponse,
    SummaryOutput,
)
from .tls import verified_context

QUOTA_CODES = {
    "insufficient_quota",
    "credit_balance_exhausted",
    "organization_spend_limit_exceeded",
    "project_spend_limit_exceeded",
    "organization_usage_limit_exceeded",
}


def _safe_identifier(value, limit=200, secret=""):
    if not isinstance(value, str) or value.startswith("sk-") or (secret and secret in value):
        return None
    return value if re.fullmatch(r"[A-Za-z0-9_.-]{1," + str(limit) + "}", value) else None


def _diagnostics(response, secret):
    details = {"http_status": response.status_code}
    if request_id := _safe_identifier(response.headers.get("x-request-id"), secret=secret):
        details["request_id"] = request_id
    if len(response.content) > 128_000:
        return details
    try:
        body = response.json()
        error = body.get("error", {})
        if isinstance(error, dict):
            for field in ("type", "code"):
                if value := _safe_identifier(error.get(field), 80, secret):
                    details["provider_" + field] = value
    except (ValueError, TypeError, AttributeError):
        pass
    try:
        seconds = float(response.headers["retry-after"])
        if math.isfinite(seconds) and 0 <= seconds <= 86_400:
            details["retry_after_seconds"] = seconds
    except (KeyError, ValueError):
        pass
    return details


class OpenAIClient:
    def __init__(self, settings, *, transport=None):
        self.settings = settings
        self.http = httpx.Client(
            base_url="https://api.openai.com",
            verify=verified_context(),
            timeout=httpx.Timeout(settings.openai_timeout_seconds, connect=10),
            follow_redirects=False,
            transport=transport,
        )

    def close(self):
        self.http.close()

    def _json(self, instructions, payload, schema, name, output_type):
        encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        if len(encoded.encode()) > 96_000:
            raise ModelError("input_limit", "Model input exceeds the configured analysis limit")
        try:
            response = self.http.post(
                "/v1/responses",
                headers={
                    "Authorization": "Bearer " + self.settings.openai_api_key.get_secret_value(),
                },
                json={
                    "model": self.settings.openai_model,
                    "instructions": instructions,
                    "input": [
                        {"role": "user", "content": [{"type": "input_text", "text": encoded}]}
                    ],
                    "reasoning": {"effort": self.settings.openai_reasoning_effort},
                    "max_output_tokens": self.settings.openai_max_output_tokens,
                    "text": {
                        "format": {
                            "type": "json_schema",
                            "name": name,
                            "schema": schema,
                            "strict": True,
                        }
                    },
                    "store": False,
                },
            )
        except httpx.HTTPError:
            raise ModelError(
                "unavailable", "OpenAI API connection failed; no automatic retry"
            ) from None
        secret = self.settings.openai_api_key.get_secret_value()
        details = _diagnostics(response, secret)
        if response.status_code == 429:
            if (
                details.get("provider_code") in QUOTA_CODES
                or details.get("provider_type") == "insufficient_quota"
            ):
                raise ModelError(
                    "quota_exceeded",
                    "OpenAI API credits or usage limit exhausted; check project billing and limits",
                    details=details,
                )
            raise ModelError(
                "rate_limited",
                "OpenAI API rate limit reached (429); no automatic retry",
                details=details,
            )
        if response.status_code == 401:
            raise ModelError(
                "authentication_failed", "OpenAI API rejected this API key", details=details
            )
        if response.status_code == 403:
            raise ModelError(
                "permission_denied",
                "OpenAI API key has no access to this resource",
                details=details,
            )
        if response.status_code == 404:
            raise ModelError(
                "model_unavailable",
                "OpenAI model or endpoint is unavailable to this project",
                details=details,
            )
        if not response.is_success:
            raise ModelError(
                "provider_error",
                f"OpenAI API returned HTTP {response.status_code}; no automatic retry",
                details=details,
            )
        if len(response.content) > 128_000:
            raise ModelError(
                "output_limit", "OpenAI response exceeds the analysis limit", details=details
            )
        try:
            body = response.json()
            if body.get("status") == "incomplete":
                raise ModelError(
                    "incomplete_output",
                    "OpenAI response is incomplete; no partial result is used",
                    details=details,
                )
            if body.get("status") != "completed" or body.get("error") is not None:
                raise ValueError("response not completed")
            text = []
            for item in body["output"]:
                if item.get("type") == "reasoning":
                    continue
                if (
                    item.get("type") != "message"
                    or item.get("role") != "assistant"
                    or item.get("status") not in {None, "completed"}
                ):
                    raise ValueError("unexpected output item")
                for part in item["content"]:
                    if part.get("type") == "refusal":
                        raise ModelError(
                            "refused",
                            "OpenAI declined this request; rules remain authoritative",
                            details=details,
                        )
                    if part.get("type") != "output_text" or not isinstance(part.get("text"), str):
                        raise ValueError("unexpected message content")
                    text.append(part["text"])
            output = output_type.model_validate_json("".join(text))
            usage = body.get("usage") or {}
            tokens = {
                key: value
                for key in ("input_tokens", "output_tokens", "total_tokens")
                if isinstance(value := usage.get(key), int)
                and not isinstance(value, bool)
                and value >= 0
            }
            reasoning = (usage.get("output_tokens_details") or {}).get("reasoning_tokens")
            if isinstance(reasoning, int) and not isinstance(reasoning, bool) and reasoning >= 0:
                tokens["reasoning_tokens"] = reasoning
        except (ValueError, TypeError, KeyError, AttributeError, ValidationError):
            raise ModelError(
                "invalid_output",
                "OpenAI did not return the required complete JSON schema",
                details=details,
            ) from None
        metadata = {"provider": "openai", "model": self.settings.openai_model, "usage": tokens}
        if details.get("request_id"):
            metadata["request_id"] = details["request_id"]
        if actual_model := _safe_identifier(body.get("model"), secret=secret):
            metadata["response_model"] = actual_model
        return ModelResponse(output.model_dump(), metadata)

    def map_lines(self, lines, devices):
        return self._json(
            MAPPING_PROMPT,
            {"lines": lines, "devices": devices},
            MAPPING_SCHEMA,
            "device_mapping",
            MappingOutput,
        )

    def summarize(self, report):
        return self._json(
            SUMMARY_PROMPT, report, SUMMARY_SCHEMA, "verification_summary", SummaryOutput
        )
