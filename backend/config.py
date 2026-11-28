"""Explicit demo/live settings. No credentials are read from request payloads."""

from typing import Literal

from pydantic import SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="APODEIXI_", env_file=".env", extra="ignore")

    mode: Literal["demo", "live"] = "demo"
    smart_city_mode: Literal["demo", "live"] | None = None
    database_url: str = "sqlite:///./data/apodeixi.db"
    officer_api_key: SecretStr = SecretStr("demo-officer-key")
    contractor_api_key: SecretStr = SecretStr("demo-contractor-key")
    service_api_key: SecretStr = SecretStr("demo-service-key")
    cors_origins: list[str] = ["http://localhost:3000", "http://localhost:5173"]
    jinius_base_url: str = "https://api.integration.platform.cy"
    jinius_contractor_client_id: str = ""
    jinius_contractor_client_secret: SecretStr = SecretStr("")
    jinius_municipality_client_id: str = ""
    jinius_municipality_client_secret: SecretStr = SecretStr("")
    contractor_tin: str = "17852948P"
    municipality_tin: str = "11496656Q"
    poll_seconds: int = 15
    max_evidence_days: int = 93
    sensor_freshness_hours: int = 24

    @model_validator(mode="after")
    def check_settings(self):
        if self.smart_city_mode is None:
            self.smart_city_mode = self.mode
        keys = [self.officer_api_key, self.contractor_api_key, self.service_api_key]
        values = [key.get_secret_value() for key in keys]
        if any(not value for value in values) or len(set(values)) != len(values):
            raise ValueError("Three distinct, nonempty role API keys are required")
        if self.mode == "live":
            if any(value.startswith("demo-") or len(value) < 24 for value in values):
                raise ValueError("Live mode requires dedicated API keys of at least 24 characters")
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
        return self
