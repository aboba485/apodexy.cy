"""Explicit demo/live settings. No credentials are read from request payloads."""

from typing import Literal
from urllib.parse import urlsplit

from pydantic import AliasChoices, Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="APODEIXI_", env_file=".env", extra="ignore", populate_by_name=True
    )

    mode: Literal["demo", "live"] = "demo"
    environment: Literal["development", "production"] = "development"
    demo_auth_enabled: bool | None = None
    auth_users_json: SecretStr = SecretStr("[]")
    session_hours: int = Field(default=8, ge=1, le=24)
    municipality_name: str = ""
    municipality_name_el: str | None = None
    contractor_name: str = ""
    contractor_name_el: str | None = None
    financing_executor: Literal["disabled", "demo"] = "disabled"
    smart_city_mode: Literal["demo", "live"] | None = None
    database_url: str = "sqlite:///./data/apodeixi.db"
    officer_api_key: SecretStr = SecretStr("demo-officer-key")
    contractor_api_key: SecretStr = SecretStr("demo-contractor-key")
    service_api_key: SecretStr = SecretStr("demo-service-key")
    cors_origins: list[str] = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ]
    jinius_base_url: str = "https://api.integration.platform.cy"
    # A direct BoC payment must never fall back to Jinius (which also moves money).
    payment_executor: Literal["jinius", "boc"] = "jinius"
    boc_mode: Literal["disabled", "sandbox"] = "disabled"
    boc_base_url: str = "https://sandbox-apis.bankofcyprus.com/df-boc-org-sb/sb/psd2"
    boc_sign_url: str = (
        "https://sandbox-apis.bankofcyprus.com/df-boc-org-sb/sb/jwssignverifyapi/sign"
    )
    boc_client_id: SecretStr = SecretStr("")
    boc_client_secret: SecretStr = SecretStr("")
    boc_redirect_uri: str = "https://localhost/"
    # A fresh setup attempt keeps earlier subscriptions/consents intact.
    boc_connection_profile: str = Field(default="", max_length=40, pattern=r"^[A-Za-z0-9._-]*$")
    boc_origin_user_id: str = "999999"
    boc_tpp_id: str = "singpaymentdata"
    boc_debtor_account_id: str = ""
    boc_creditor_account_id: str = ""
    boc_creditor_bank_id: str = ""
    boc_beneficiary_tin: str = ""
    jinius_contractor_client_id: str = ""
    jinius_contractor_client_secret: SecretStr = SecretStr("")
    jinius_municipality_client_id: str = ""
    jinius_municipality_client_secret: SecretStr = SecretStr("")
    contractor_tin: str = Field(default="17852948P", min_length=1, max_length=80)
    municipality_tin: str = Field(default="11496656Q", min_length=1, max_length=80)
    poll_seconds: int = 15
    max_evidence_days: int = 93
    sensor_freshness_hours: int = 24
    # How often the worker re-reads the whole device catalogue for the per-service counts. 0 = never.
    city_snapshot_minutes: int = Field(default=15, ge=0, le=1440)
    agent_auto_analyze: bool = True
    agent_llm_enabled: bool = False
    agent_max_lines: int = 50
    openai_model: str = Field(default="gpt-6-luna", min_length=1, max_length=200)
    openai_api_key: SecretStr = Field(
        default=SecretStr(""),
        validation_alias=AliasChoices("APODEIXI_OPENAI_API_KEY", "OPENAI_API_KEY"),
    )
    openai_timeout_seconds: int = 45
    openai_max_output_tokens: int = 2048
    openai_reasoning_effort: Literal["none", "low", "medium", "high", "xhigh", "max"] = "low"

    @model_validator(mode="after")
    def check_settings(self):
        if self.smart_city_mode is None:
            self.smart_city_mode = self.mode
        isolated_demo = (
            self.environment == "development"
            and self.mode == "demo"
            and self.smart_city_mode == "demo"
            and self.boc_mode == "disabled"
            and not self.agent_llm_enabled
        )
        if self.demo_auth_enabled is None:
            self.demo_auth_enabled = isolated_demo
        if self.demo_auth_enabled and not isolated_demo:
            raise ValueError("Demo authentication/reset requires an isolated development demo")
        if self.financing_executor == "demo" and not isolated_demo:
            raise ValueError("Synthetic financing is allowed only in an isolated development demo")
        if self.boc_mode == "sandbox":
            if (
                not self.boc_client_id.get_secret_value()
                or not self.boc_client_secret.get_secret_value()
            ):
                raise ValueError("BoC sandbox requires its own client ID and secret")
            for address in (self.boc_base_url, self.boc_sign_url):
                parsed = urlsplit(address)
                if (
                    parsed.scheme != "https"
                    or parsed.netloc != "sandbox-apis.bankofcyprus.com"
                    or parsed.query
                    or parsed.fragment
                ):
                    raise ValueError("Only the official BoC sandbox API is supported")
            redirect = urlsplit(self.boc_redirect_uri)
            if (
                redirect.scheme != "https"
                or not redirect.netloc
                or redirect.query
                or redirect.fragment
            ):
                raise ValueError(
                    "BoC redirect URI must be the registered HTTPS address without query/fragment"
                )
        keys = [self.officer_api_key, self.contractor_api_key, self.service_api_key]
        values = [key.get_secret_value() for key in keys]
        if any(not value for value in values) or len(set(values)) != len(values):
            raise ValueError("Three distinct, nonempty role API keys are required")
        if self.mode == "live" or self.environment == "production":
            if any(value.startswith("demo-") or len(value) < 24 for value in values):
                raise ValueError("Live mode requires dedicated API keys of at least 24 characters")
        if self.mode == "live":
            if not all(
                (
                    self.jinius_contractor_client_id,
                    self.jinius_contractor_client_secret.get_secret_value(),
                    self.jinius_municipality_client_id,
                    self.jinius_municipality_client_secret.get_secret_value(),
                )
            ):
                raise ValueError("Live mode requires both Jinius credential pairs")
        if self.poll_seconds < 5 or self.max_evidence_days < 1:
            raise ValueError("poll_seconds must be >= 5 and max_evidence_days >= 1")
        if not 1 <= self.sensor_freshness_hours <= 24:
            raise ValueError("sensor_freshness_hours must be between 1 and 24")
        if not 1 <= self.agent_max_lines <= 100:
            raise ValueError("agent_max_lines must be between 1 and 100")
        if (
            not 5 <= self.openai_timeout_seconds <= 120
            or not 256 <= self.openai_max_output_tokens <= 4096
        ):
            raise ValueError(
                "OpenAI timeout must be 5..120 seconds and max_output_tokens 256..4096"
            )
        if self.agent_llm_enabled and not self.openai_api_key.get_secret_value().strip():
            raise ValueError("agent_llm_enabled requires APODEIXI_OPENAI_API_KEY or OPENAI_API_KEY")
        return self
