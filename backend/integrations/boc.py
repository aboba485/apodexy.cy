"""BoC PSD2 sandbox wire contract. No sample payee, signed-payload fallback or retry of writes."""

import base64
import json
import threading
import time
from decimal import Decimal
from urllib.parse import quote, urlencode
from uuid import uuid4

import httpx

from ..errors import UpstreamError
from .tls import verified_context


def encode_json(value):
    if isinstance(value, Decimal):
        if not value.is_finite():
            raise ValueError("Nonfinite money")
        return str(value)
    if isinstance(value, dict):
        return "{" + ",".join(json.dumps(k) + ":" + encode_json(v) for k, v in value.items()) + "}"
    if isinstance(value, list):
        return "[" + ",".join(encode_json(v) for v in value) + "]"
    return json.dumps(value, ensure_ascii=False)


def subscription_object(raw):
    if isinstance(raw, list) and len(raw) == 1:
        raw = raw[0]
    if not isinstance(raw, dict):
        raise UpstreamError("BoC returned an invalid subscription")
    return raw


class BocClient:
    def __init__(self, settings, *, transport=None):
        self.settings = settings
        self.http = httpx.Client(
            verify=verified_context(), transport=transport, timeout=25, follow_redirects=False
        )
        self._lock = threading.Lock()
        self._token, self._expires = None, 0

    def close(self):
        self.http.close()

    def token(self, code=None):
        data = {
            "grant_type": "authorization_code" if code else "client_credentials",
            "client_id": self.settings.boc_client_id.get_secret_value(),
            "client_secret": self.settings.boc_client_secret.get_secret_value(),
            "scope": "UserOAuth2Security" if code else "TPPOAuth2Security",
        }
        if code:
            data["code"] = code
        raw = self._send(
            "POST", self.settings.boc_base_url + "/oauth2/token", data=data, write=bool(code)
        )
        if (
            not isinstance(raw, dict)
            or not isinstance(raw.get("access_token"), str)
            or not raw["access_token"]
        ):
            raise UpstreamError("BoC did not return an access token", ambiguous=bool(code))
        if data["scope"] not in str(raw.get("scope", "")).split():
            raise UpstreamError("BoC returned a token for the wrong scope", ambiguous=bool(code))
        try:
            lifetime = int(raw["expires_in"])
        except (KeyError, TypeError, ValueError):
            raise UpstreamError(
                "BoC did not return a token lifetime", ambiguous=bool(code)
            ) from None
        if lifetime <= 0:
            raise UpstreamError("BoC returned an expired token", ambiguous=bool(code))
        return raw["access_token"], lifetime

    def app_token(self):
        with self._lock:
            if self._token is None or time.monotonic() >= self._expires:
                self._token, lifetime = self.token()
                self._expires = time.monotonic() + max(0, lifetime - 30)
            return self._token

    def _send(self, method, url, *, write=False, **kwargs):
        try:
            response = self.http.request(method, url, **kwargs)
        except httpx.HTTPError:
            raise UpstreamError("BoC connection failed", ambiguous=write) from None
        if not 200 <= response.status_code < 300:
            raise UpstreamError(
                f"BoC returned HTTP {response.status_code}",
                ambiguous=write and response.status_code >= 500,
                status=response.status_code,
            )
        try:
            return response.json(parse_float=Decimal)
        except (ValueError, TypeError):
            raise UpstreamError("BoC returned invalid JSON", ambiguous=write) from None

    def request(
        self, method, path, *, subscription_id=None, user_token=None, payload=None, journey_id=None
    ):
        timestamp = str(int(time.time()))
        headers = {
            "Authorization": "Bearer " + (user_token or self.app_token()),
            "Content-Type": "application/json",
            "Accept": "application/json",
            "journeyId": journey_id or str(uuid4()),
            "correlationId": str(uuid4()),
            "timeStamp": timestamp,
            "loginTimeStamp": timestamp,
            "originUserId": self.settings.boc_origin_user_id,
            "lang": "en",
            "tppId": self.settings.boc_tpp_id,
            "customerIP": "127.0.0.1",
            "customerSessionId": journey_id or str(uuid4()),
            "customerDevice": "apodeixi",
        }
        if subscription_id:
            headers["subscriptionId"] = subscription_id
        kwargs = {"headers": headers}
        if payload is not None:
            kwargs["content"] = encode_json(payload).encode()
        try:
            return self._send(
                method, self.settings.boc_base_url + path, write=method != "GET", **kwargs
            )
        except UpstreamError as error:
            if error.status == 401 and user_token is None:
                with self._lock:
                    self._token, self._expires = None, 0
                if method == "GET":
                    headers["Authorization"] = "Bearer " + self.app_token()
                    return self._send(method, self.settings.boc_base_url + path, **kwargs)
            raise

    def authorization_url(self, purpose, resource_id, state):
        return (
            self.settings.boc_base_url
            + "/oauth2/authorize?"
            + urlencode(
                {
                    "response_type": "code",
                    "redirect_uri": self.settings.boc_redirect_uri,
                    "scope": "UserOAuth2Security",
                    "client_id": self.settings.boc_client_id.get_secret_value(),
                    "subscriptionid" if purpose == "subscription" else "paymentid": resource_id,
                    "state": state,
                }
            )
        )

    def create_subscription(self, payload):
        return subscription_object(self.request("POST", "/v1/subscriptions", payload=payload))

    def get_subscription(self, subscription_id, user_token=None):
        raw = subscription_object(
            self.request(
                "GET", "/v1/subscriptions/" + quote(subscription_id, safe=""), user_token=user_token
            )
        )
        if raw.get("subscriptionId", raw.get("SubscriptionId", subscription_id)) != subscription_id:
            raise UpstreamError("BoC returned a different subscription")
        return raw

    def activate_subscription(self, subscription_id, consent, user_token):
        selected = consent.get("selectedAccounts")
        expiration = consent.get("expirationDate") or consent.get("duration", {}).get("endDate")
        if (
            not selected
            or not expiration
            or any(not isinstance(a, dict) or not a.get("accountId") for a in selected)
        ):
            raise UpstreamError(
                "BoC consent lacks approved accounts or expiration; no account fallback is allowed"
            )
        payload = {key: consent[key] for key in ("accounts", "payments")}
        payload.update(
            subscriptionId=subscription_id,
            status="INPROGRESS",
            description="SUBSCRIPTION",
            expirationDate=expiration,
            selectedAccounts=[{"accountId": a["accountId"]} for a in selected],
        )
        activated = subscription_object(
            self.request(
                "PATCH",
                "/v1/subscriptions/" + quote(subscription_id, safe=""),
                user_token=user_token,
                payload=payload,
            )
        )
        if activated.get(
            "subscriptionId", activated.get("SubscriptionId", subscription_id)
        ) != subscription_id or {
            a.get("accountId") for a in activated.get("selectedAccounts", [])
        } != {a["accountId"] for a in selected}:
            raise UpstreamError(
                "BoC activation differs from the approved account selection", ambiguous=True
            )
        return activated

    def accounts(self, subscription_id):
        raw = self.request("GET", "/v1/accounts", subscription_id=subscription_id)
        if not isinstance(raw, list):
            raise UpstreamError("BoC returned an invalid accounts list")
        return raw

    def account_data(self, subscription_id, account_id, kind, query=""):
        path = "/v1/accounts/" + quote(account_id, safe="")
        path += "/" + kind if kind else ""
        return self.request("GET", path + query, subscription_id=subscription_id)

    def sign(self, instruction):
        raw = self._send(
            "POST",
            self.settings.boc_sign_url,
            headers={"Content-Type": "application/json", "tppId": self.settings.boc_tpp_id},
            content=encode_json(instruction).encode(),
        )
        try:
            payload = raw["payload"]
            decoded = json.loads(
                base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)), parse_float=Decimal
            )
            if decoded != instruction or not raw["signatures"]:
                raise ValueError()
        except (KeyError, ValueError, TypeError):
            raise UpstreamError(
                "BoC signing helper did not sign the exact approved instruction"
            ) from None
        return raw

    def initiate(self, subscription_id, signed, operation_id):
        return self.request(
            "POST",
            "/v1/payments/initiate",
            subscription_id=subscription_id,
            payload=signed,
            journey_id=operation_id,
        )

    def execute(self, subscription_id, payment_id, user_token, operation_id):
        return self.request(
            "POST",
            "/v1/payments/" + quote(payment_id, safe="") + "/execute",
            subscription_id=subscription_id,
            user_token=user_token,
            payload={},
            journey_id=operation_id,
        )

    def payment(self, subscription_id, payment_id):
        return self.request(
            "GET", "/v1/payments/" + quote(payment_id, safe=""), subscription_id=subscription_id
        )
