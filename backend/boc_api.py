"""Officer-only bank controls. The public OAuth callback accepts a one-use state."""

from datetime import date, datetime
from decimal import Decimal
from typing import Annotated, Literal
from urllib.parse import urlencode

from fastapi import Header, Query
from pydantic import BaseModel, Field, SecretStr, model_validator

from .boc_service import plain
from .errors import DomainError
from .schemas import MoneyInput, StrictModel


class SelectedBankAccount(BaseModel):
    accountId: str


class BocConnectionOut(BaseModel):
    mode: Literal["disabled", "sandbox"]
    api_family: Literal["psd2"]
    connection_id: str
    subscription_id: str | None
    status: str
    bank_status: str | None = None
    oauth_error: str | None = None
    profile: str = "default"
    selected_accounts: list[SelectedBankAccount]
    redirect_uri: str
    jinius_external_settlement: Literal["not_supported"]


class BocAuthorizeOut(BaseModel):
    consent_id: str
    authorization_url: str
    expires_at: datetime


class BocConsentOut(BaseModel):
    status: Literal["consumed"]
    purpose: Literal["subscription", "payment"]
    operation_id: str | None


class BocLinkOut(BaseModel):
    operation_id: str
    jinius_sync_status: str


class BocSubscriptionRequest(StrictModel):
    payment_limit: int = Field(default=100, ge=1, le=1_000_000)
    payment_amount: MoneyInput = Field(
        default=Decimal("10000.00"), gt=0, max_digits=14, decimal_places=2
    )


class BocAttachSubscriptionRequest(StrictModel):
    subscription_id: str = Field(min_length=1, max_length=200)


class BocAuthorizeRequest(StrictModel):
    purpose: Literal["subscription", "payment"]
    operation_id: str | None = None

    @model_validator(mode="after")
    def resource(self):
        if (self.purpose == "payment") != bool(self.operation_id):
            raise ValueError("operation_id is required only for payment consent")
        return self


class BocCompleteRequest(StrictModel):
    redirect_url: SecretStr


class BocLinkRequest(StrictModel):
    external_payment_id: str = Field(min_length=1, max_length=200)


class BocPrivateHeaders:
    """Do not cache bank data or log OAuth codes in callback query strings."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not scope.get("path", "").startswith("/api/boc/"):
            return await self.app(scope, receive, send)

        async def private_send(message):
            if message["type"] == "http.response.start":
                message["headers"] = [
                    *message.get("headers", []),
                    (b"cache-control", b"no-store"),
                    (b"referrer-policy", b"no-referrer"),
                ]
                if scope.get("path") == "/api/boc/oauth/callback":
                    # Parameters have been consumed by the endpoint. Uvicorn logs
                    # at response start, so it now sees no code/state in the URL.
                    scope["query_string"] = b""
            await send(message)

        try:
            await self.app(scope, receive, private_send)
        finally:
            if scope.get("path") == "/api/boc/oauth/callback":
                scope["query_string"] = b""


def register_boc_routes(app, service, Officer):
    Key = Annotated[str, Header(alias="Idempotency-Key", min_length=8, max_length=128)]

    @app.get("/api/boc/connection", response_model=BocConnectionOut, tags=["BoC sandbox"])
    def connection(_identity: Officer, refresh: bool = False):
        return service.refresh_connection() if refresh else service.connection()

    @app.post("/api/boc/subscriptions", response_model=BocConnectionOut, tags=["BoC sandbox"])
    def create_subscription(request: BocSubscriptionRequest, key: Key, _identity: Officer):
        return service.create_subscription(request, key)

    @app.post(
        "/api/boc/subscriptions/attach",
        response_model=BocConnectionOut,
        tags=["BoC sandbox"],
        description="Attach an existing subscription owned by this BoC application. Requires bank-confirmed ACTV consent, unexpired account selection and matching account reads. Does not create or activate a bank subscription.",
    )
    def attach_subscription(request: BocAttachSubscriptionRequest, key: Key, _identity: Officer):
        return service.attach_subscription(request.subscription_id, key)

    @app.post("/api/boc/authorize", response_model=BocAuthorizeOut, tags=["BoC sandbox"])
    def authorize(request: BocAuthorizeRequest, _identity: Officer):
        return service.authorize(request.purpose, request.operation_id)

    @app.post(
        "/api/boc/consents/complete",
        response_model=BocConsentOut,
        tags=["BoC sandbox"],
        description="Paste the full registered HTTPS redirect URL after bank consent. Codes and user tokens are not persisted.",
    )
    def complete(request: BocCompleteRequest, _identity: Officer):
        return service.complete_redirect(request.redirect_url.get_secret_value())

    @app.get("/api/boc/oauth/callback", response_model=BocConsentOut, tags=["BoC sandbox"])
    def callback(
        state: str = Query(min_length=20, max_length=200),
        code: str | None = Query(default=None, max_length=2000),
        error: str | None = Query(default=None, max_length=200),
    ):
        return service.complete(state, code, error)

    @app.get("/api/boc/accounts", tags=["BoC sandbox"])
    def accounts(_identity: Officer):
        return {"items": plain(service.accounts()), "provider": "boc_sandbox"}

    @app.get("/api/boc/accounts/{account_id}", tags=["BoC sandbox"])
    def account(account_id: str, _identity: Officer):
        return plain(service.account_data(account_id, ""))

    @app.get("/api/boc/accounts/{account_id}/balance", tags=["BoC sandbox"])
    def balance(account_id: str, _identity: Officer):
        return plain(service.account_data(account_id, "balance"))

    @app.get("/api/boc/accounts/{account_id}/statement", tags=["BoC sandbox"])
    def statement(
        account_id: str,
        start_date: date,
        end_date: date,
        _identity: Officer,
        max_count: int = Query(100, ge=1, le=1000),
    ):
        if start_date > end_date or (end_date - start_date).days > 93:
            raise DomainError(
                "invalid_statement_period", "Choose an ordered period of at most 93 days", 422
            )
        query = "?" + urlencode(
            {
                "startDate": start_date.strftime("%d/%m/%Y"),
                "endDate": end_date.strftime("%d/%m/%Y"),
                "maxCount": max_count,
            }
        )
        return plain(service.account_data(account_id, "statement", query))

    @app.get("/api/boc/invoices/{invoice_id}/unmatched-jinius-payments", tags=["BoC sandbox"])
    def observations(invoice_id: str, _identity: Officer):
        return {"items": service.observations(invoice_id)}

    @app.post(
        "/api/boc/payments/{operation_id}/link-jinius",
        response_model=BocLinkOut,
        tags=["BoC sandbox"],
    )
    def link(operation_id: str, request: BocLinkRequest, _identity: Officer):
        return service.link_jinius(operation_id, request.external_payment_id)
