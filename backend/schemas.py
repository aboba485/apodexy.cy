from decimal import Decimal
from typing import Annotated, Any, Literal

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field


def decimal_string(value):
    if not isinstance(value, str):
        raise ValueError("Monetary amounts must be decimal strings, never JSON floats")
    return value


MoneyInput = Annotated[Decimal, BeforeValidator(decimal_string, json_schema_input_type=str)]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class ApproveRequest(StrictModel):
    version: int = Field(ge=1)
    amount: MoneyInput | None = Field(default=None, gt=0, max_digits=14, decimal_places=2)
    note: str | None = Field(default=None, max_length=3000)


class RejectRequest(StrictModel):
    version: int = Field(ge=1)
    rejection_reason: str = Field(min_length=1, max_length=3000)


class PayRequest(StrictModel):
    version: int = Field(ge=1)
    amount: MoneyInput | None = Field(default=None, gt=0, max_digits=14, decimal_places=2)


class MappingRequest(StrictModel):
    version: int = Field(ge=1)
    device_id: str = Field(min_length=1, max_length=200)


class EvidenceRequest(StrictModel):
    version: int = Field(ge=1)


class AnalyzeRequest(EvidenceRequest):
    force: bool = False


class LineVerdict(StrictModel):
    line_id: str
    verdict: Literal["confirmed", "not_confirmed", "no_data"]
    reason: str = Field(min_length=1, max_length=3000)
    evidence_ids: list[str] = Field(min_length=1)


class VerificationResult(StrictModel):
    version: int = Field(ge=1)
    lines: list[LineVerdict] = Field(min_length=1)
    summary: str = Field(min_length=1, max_length=10000)


class CreateInvoiceRequest(StrictModel):
    payload: dict[str, Any]


class ReconcileRequest(StrictModel):
    external_payment_id: str | None = Field(default=None, max_length=200)
    external_invoice_id: str | None = Field(default=None, max_length=200)


class AdoptSourceRequest(StrictModel):
    version: int = Field(ge=1)
    note: str = Field(min_length=1, max_length=3000)
