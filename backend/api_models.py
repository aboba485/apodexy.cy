"""Response contracts shared by OpenAPI, the frontend and future agent tools."""

from datetime import date, datetime
from typing import Any, Literal

from pydantic import BaseModel

from .frontend_models import EvidencePanel, FinancingOfferOut, LineGlyph, VerdictCounts
from .schemas import LineVerdict, VerificationResult


class ErrorDetail(BaseModel):
    field: list[str | int]
    message: str
    type: str


class ErrorBody(BaseModel):
    code: str
    message: str
    details: list[ErrorDetail] | None = None


class ErrorEnvelope(BaseModel):
    error: ErrorBody


class AuthCapabilities(BaseModel):
    scheme: Literal["bearer"] = "bearer"
    password_sign_in: bool
    demo_sign_in: bool


class HealthOut(BaseModel):
    status: Literal["ok"] = "ok"
    mode: Literal["demo", "live"]
    environment: Literal["development", "production"]
    smart_city_mode: Literal["demo", "live"]
    ai_verifier_connected: bool
    verification_rules: str
    auth: AuthCapabilities


class DeviceOut(BaseModel):
    name: str
    type: str
    lat: float | None
    lon: float | None


class DevicePage(BaseModel):
    items: list[DeviceOut]
    total: int
    limit: int
    offset: int


class SyncOut(BaseModel):
    imported: int
    refreshed: int
    status: Literal["succeeded"]


class PeriodOut(BaseModel):
    start_date: date | None
    end_date: date | None


class OperationOut(BaseModel):
    id: str
    invoice_id: str | None
    action: str
    status: Literal["sending", "succeeded", "failed", "unknown"]
    error: str | None
    created_at: datetime
    updated_at: datetime
    payment_executor: Literal["jinius", "boc"] | None = None
    bank_stage: str | None = None


class PaymentOut(BaseModel):
    id: str
    external_id: str | None
    amount: str
    currency: str
    status: Literal["sending", "submitted", "pending", "completed", "rejected", "unknown"]
    reference: str | None
    created_at: datetime
    updated_at: datetime
    executor: Literal["jinius", "boc"] = "jinius"
    provider_payment_id: str | None = None
    bank_stage: str | None = None
    jinius_sync_status: str | None = None
    payee: Literal["contractor", "bank", "unknown"] = "unknown"
    payee_name: str | None = None


class EvidenceOut(BaseModel):
    id: str
    line_id: str
    device_id: str | None
    status: str
    data: dict[str, Any]
    captured_at: datetime


class RunOut(BaseModel):
    id: str
    invoice_id: str
    version: int
    status: Literal["queued", "collecting", "ready", "completed", "superseded", "failed"]
    created_at: datetime
    completed_at: datetime | None
    result: VerificationResult | None
    evidence: list[EvidenceOut]


class AnalysisOut(BaseModel):
    id: str
    invoice_id: str
    version: int
    run_id: str | None
    status: Literal["queued", "running", "completed", "superseded", "failed"]
    error: str | None
    created_at: datetime
    completed_at: datetime | None
    report: dict[str, Any] | None
    mapping: list[dict[str, Any]]
    llm: dict[str, Any]
    summary: str | None = None
    summary_language: Literal["en", "el"] = "en"
    summary_source: Literal["openai", "rules"] | None = None


class InvoiceSummary(BaseModel):
    summary_language: Literal["en", "el"] | None = None
    summary_source: Literal["openai", "rules"] | None = None
    service_type: str = "other"
    service_types: list[str] = []
    line_counts: VerdictCounts | None = None
    line_verdicts: list[LineGlyph] = []
    verification_withheld: bool = False
    financed: bool = False
    financing: FinancingOfferOut | None = None
    payment_reconciliation_required: bool = False
    id: str
    external_id: str
    number: str
    contractor: str
    contract_number: str | None
    currency: str
    amount: str
    verified_amount: str | None
    approved_amount: str | None
    paid_amount: str
    outstanding_amount: str
    approved_remaining: str
    reserved_amount: str
    approved_settled: bool
    status: str
    source_status: str
    source_conflict: bool
    pricing_supported: bool
    verification_status: str
    version: int
    period: PeriodOut
    decision_note: str | None
    summary: str | None
    latest_run_id: str | None
    pending_operation_id: str | None
    created_at: datetime
    updated_at: datetime


class LineOut(BaseModel):
    id: str
    position: int
    code: str | None
    device_id: str | None
    description: str
    quantity: str
    unit: str
    unit_price: str
    amount: str
    verification: LineVerdict | None
    evidence_panel: EvidencePanel | None = None


class EventOut(BaseModel):
    id: str
    kind: str
    actor: str
    data: dict[str, Any]
    created_at: datetime


class InvoiceDetail(InvoiceSummary):
    lines: list[LineOut]
    payments: list[PaymentOut]
    events: list[EventOut]
    verification: RunOut | None
    analysis: AnalysisOut | None = None


class InvoicePage(BaseModel):
    items: list[InvoiceSummary]
    total: int
    limit: int
    offset: int


class PublicInvoiceSnapshot(BaseModel):
    number: str
    contractor: str
    contract_number: str | None
    period: PeriodOut
    currency: str
    billed_amount: str
    verified_amount: str | None
    not_confirmed_amount: str | None = None
    no_data_amount: str | None = None
    approved_amount: str
    previously_paid_amount: str
    work_types: list[Literal["lighting", "waste_collection", "other"]]
    work_description: str


class PublicInvoice(PublicInvoiceSnapshot):
    id: str
    publication_id: str
    version: int
    paid_amount: str
    outstanding_amount: str


class PublicPage(BaseModel):
    items: list[PublicInvoice]
    total: int
    limit: int
    offset: int
