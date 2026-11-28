"""Jinius transport from JINIUS_HANDOFF.md. Wire schemas still need the team's Swagger.

No speculative retry of a financial write: a timeout/5xx has an unknown outcome.
Tokens are cached independently for each legal entity, with a 30-second margin.
"""

import threading
import time
from typing import Literal
from urllib.parse import quote, urlparse

import httpx

from backend.config import Settings
from backend.errors import UpstreamError
from backend.normalization import cents, money

from .tls import verified_context

Role = Literal["contractor", "municipality"]


class JiniusClient:
    def __init__(self, settings: Settings, http: httpx.Client | None = None):
        self.base = settings.jinius_base_url.rstrip("/")
        self.http = http or httpx.Client(
            timeout=30, follow_redirects=False, verify=verified_context()
        )
        self.credentials = {
            "contractor": (
                settings.jinius_contractor_client_id,
                settings.jinius_contractor_client_secret.get_secret_value(),
            ),
            "municipality": (
                settings.jinius_municipality_client_id,
                settings.jinius_municipality_client_secret.get_secret_value(),
            ),
        }
        self.tokens: dict[str, tuple[str, float]] = {}
        self.locks = {role: threading.Lock() for role in self.credentials}

    def close(self):
        self.http.close()

    def _token(self, role: Role, *, refresh=False):
        with self.locks[role]:
            token, deadline = self.tokens.get(role, ("", 0))
            if not refresh and token and time.monotonic() < deadline:
                return token
            client_id, secret = self.credentials[role]
            try:
                response = self.http.post(
                    f"{self.base}/oauth/token",
                    data={
                        "grant_type": "client_credentials",
                        "client_id": client_id,
                        "client_secret": secret,
                    },
                )
                response.raise_for_status()
                data = response.json()
                token = data["access_token"]
                lifetime = float(data["expires_in"])
                if not isinstance(token, str) or not token or lifetime <= 0:
                    raise ValueError("Invalid token response")
            except (httpx.HTTPError, KeyError, ValueError, TypeError) as error:
                raise UpstreamError("Jinius authentication failed") from error
            self.tokens[role] = (token, time.monotonic() + max(0, lifetime - 30))
            return token

    def _request(self, role: Role, method: str, path: str, **kwargs):
        write = method != "GET"
        extra_headers = kwargs.pop("headers", {})
        for attempt in range(2):
            token = self._token(role, refresh=bool(attempt))
            try:
                response = self.http.request(
                    method,
                    f"{self.base}{path}",
                    headers={**extra_headers, "Authorization": f"Bearer {token}"},
                    **kwargs,
                )
            except httpx.RequestError as error:
                raise UpstreamError("Jinius connection failed", ambiguous=write) from error
            if response.status_code == 401 and attempt == 0:
                continue  # Explicit rejection; refresh this entity's token once.
            if not response.is_success:
                raise UpstreamError(
                    f"Jinius returned HTTP {response.status_code}",
                    status=response.status_code,
                    ambiguous=write and response.status_code >= 500,
                )
            if response.status_code == 204 or not response.content:
                return {}
            try:
                return response.json()
            except ValueError as error:
                raise UpstreamError("Jinius returned invalid JSON", ambiguous=write) from error
        raise UpstreamError("Jinius rejected the refreshed token", status=401)

    def list_payable(self, modified_after: str | None = None):
        params = {"status": "WaitingApproval"}
        if modified_after:
            params["modifiedAfterDate"] = modified_after
        page = self._request("municipality", "GET", "/v3/invoices/payable", params=params)
        invoices = []
        visited = set()
        while True:
            if isinstance(page, list):
                return invoices + page
            if not isinstance(page, dict):
                raise UpstreamError("Unsupported Jinius invoice page; cursor was not advanced")
            items = page.get("documents", page.get("items", page.get("invoices", page.get("data"))))
            if not isinstance(items, list):
                raise UpstreamError("Unsupported Jinius invoice page; cursor was not advanced")
            invoices.extend(items)
            links = page.get("links") or {}
            next_url = page.get("next") or (links.get("next") if isinstance(links, dict) else None)
            if isinstance(next_url, dict):
                next_url = next_url.get("href")
            if not next_url:
                metadata = page.get("pageResponse") or {}
                if not isinstance(metadata, dict):
                    raise UpstreamError("Unsupported Jinius pagination metadata")
                total = metadata.get("totalItems", page.get("totalCount", page.get("total")))
                more_pages = metadata.get("currentPage", 1) < metadata.get("totalPages", 1)
                if (
                    page.get("hasMore")
                    or more_pages
                    or (isinstance(total, int) and total > len(invoices))
                ):
                    raise UpstreamError("Unknown Jinius pagination; cursor was not advanced")
                return invoices
            parsed = urlparse(next_url)
            if parsed.netloc and (parsed.scheme, parsed.netloc) != (
                urlparse(self.base).scheme,
                urlparse(self.base).netloc,
            ):
                raise UpstreamError("Jinius returned an off-origin pagination link")
            path = parsed.path + (f"?{parsed.query}" if parsed.query else "")
            if parsed.path != "/v3/invoices/payable" or path in visited or len(visited) >= 1000:
                raise UpstreamError("Jinius returned an invalid pagination link")
            visited.add(path)
            page = self._request("municipality", "GET", path)

    def get_invoice(self, external_id: str, role: Role = "municipality"):
        return self._request(role, "GET", f"/v3/invoices/{quote(external_id, safe='')}")

    def create_invoice(self, payload: dict):
        return self._request("contractor", "POST", "/v3/invoices", json=payload)

    def approve(self, external_id: str):
        return self._request(
            "municipality", "POST", f"/v3/invoices/{quote(external_id, safe='')}/approve"
        )

    def reject(self, external_id: str, reason: str):
        return self._request(
            "municipality",
            "POST",
            f"/v3/invoices/{quote(external_id, safe='')}/reject",
            json={"rejectionReason": reason},
        )

    def pay(self, external_id: str, amount: str):
        # Serialize a JSON number from validated cents, without binary float rounding.
        numeric_amount = money(cents(amount))
        return self._request(
            "municipality",
            "POST",
            f"/v3/invoices/{quote(external_id, safe='')}/payments",
            headers={"Content-Type": "application/json"},
            content=f'{{"paymentAmount":{numeric_amount}}}',
        )
