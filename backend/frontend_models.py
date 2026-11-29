"""Frontend-facing presentation contracts; canonical amounts are decimal strings."""

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel


class VerdictCounts(BaseModel):
    confirmed: int = 0
    not_confirmed: int = 0
    no_data: int = 0
    pending: int = 0


class LineGlyph(BaseModel):
    line_id: str
    device_id: str | None
    verdict: Literal["confirmed", "not_confirmed", "no_data"] | None


class NightState(BaseModel):
    night: date
    start_at: datetime
    end_at: datetime
    state: Literal["lit", "dark", "no_data"]
    watts: str | None
    sample_count: int
    observed_at: datetime | None


class DayState(BaseModel):
    date: date
    state: Literal["online", "offline", "no_data"]
    sample_count: int
    observed_at: datetime | None


class FillPoint(BaseModel):
    ts: datetime
    level: str


class PickupPoint(BaseModel):
    ts: datetime
    level_before: str
    level_after: str


class EvidencePanel(BaseModel):
    kind: Literal["lighting", "waste_collection", "camera", "info_screen", "other"]
    evidence_ids: list[str]
    captured_at: datetime | None
    repair_cutoff: datetime | None
    platform_state: Literal["online", "offline", "unknown"]
    timezone: Literal["Asia/Nicosia"] = "Asia/Nicosia"
    basis: Literal["last_observed_in_window"] = "last_observed_in_window"
    history_complete: bool
    truncated: bool
    rule_supported: bool
    sla_used: str | None
    nights: list[NightState] = []
    days: list[DayState] = []
    pickups: list[PickupPoint] = []
    fill_series: list[FillPoint] = []


class FinancingOfferOut(BaseModel):
    id: str
    invoice_id: str
    invoice_version: int
    currency: Literal["EUR"] = "EUR"
    status: Literal["offered", "accepted", "paid", "repaid", "unknown", "failed", "cancelled"]
    financed: str
    advance: str
    fee: str
    net_today: str
    reserve: str
    contractor_total: str
    advance_rate: Literal["0.95"] = "0.95"
    fee_rate: Literal["0.01"] = "0.01"
    repaid_amount: str
    remainder_released: str
    reserve_released: bool
    can_accept: bool
    execution: Literal["synthetic_demo", "unavailable"]
    advance_reference: str | None
    repayment_reference: str | None
    reserve_reference: str | None
    accepted_at: datetime | None
    paid_at: datetime | None
    repaid_at: datetime | None


class CityStatus(BaseModel):
    state: Literal["unknown", "operational", "degraded", "unavailable"]
    scope: Literal["saved_observed_devices"] = "saved_observed_devices"
    observed_devices: int
    fresh_devices: int
    stale_or_missing_devices: int
    checked_at: datetime | None


class CityService(BaseModel):
    """Every catalogue device of one service, sorted by its own latest telemetry."""

    service_type: Literal["lighting", "waste_collection", "camera", "info_screen"]
    scope: Literal["provider_catalogue_snapshot"] = "provider_catalogue_snapshot"
    origin: Literal["smart_nicosia", "synthetic_demo"]
    total: int
    active: int
    faulty: int
    silent: int
    checked_at: datetime


class CityDevice(BaseModel):
    """One catalogue device with the provider's coordinates and its state in the snapshot."""

    name: str
    service_type: Literal["lighting", "waste_collection", "camera", "info_screen"]
    lat: float
    lon: float
    state: Literal["active", "faulty", "silent"]


class CityDevices(BaseModel):
    """The devices of the saved snapshot that have a position. Empty until the first one.

    ``scope`` says which devices: the whole catalogue (an officer), or the devices a
    contractor's invoices name that are faulty or silent (that contractor).
    """

    scope: Literal["provider_catalogue_snapshot", "contractor_invoiced_not_working"]
    origin: Literal["smart_nicosia", "synthetic_demo"] | None
    checked_at: datetime | None
    unlocated: int
    items: list[CityDevice]


class WorkspaceParty(BaseModel):
    name: str
    name_el: str | None


class WorkspaceOut(BaseModel):
    municipality: WorkspaceParty
    contractor: WorkspaceParty
    city_status: CityStatus
    city_services: list[CityService]
    synced_at: datetime | None
    language: Literal["en", "el"]
    financing_execution: Literal["synthetic_demo", "unavailable"]


class OfficerTotals(BaseModel):
    invoiced: str
    confirmed: str
    not_confirmed: str
    no_data: str
    rejected: str
    undecided: str
    unverified: str


class OfficerSummary(BaseModel):
    month: str
    currency: Literal["EUR"] = "EUR"
    invoice_count: int
    totals: OfficerTotals


class PublicServiceSummary(BaseModel):
    service_type: str
    paid: str
    confirmed: str
    not_confirmed: str
    no_data: str
    unverified: str
    not_approved: str
    publication_count: int


class RecentPublicPayment(BaseModel):
    publication_id: str
    invoice_id: str
    version: int
    paid_at: datetime
    amount: str
    contractor: str
    service_type: str


class PublicSummary(BaseModel):
    month: str
    currency: Literal["EUR"] = "EUR"
    paid: str
    confirmed: str
    not_confirmed: str
    no_data: str
    unverified: str
    not_approved: str
    services: list[PublicServiceSummary]
    recent_payments: list[RecentPublicPayment]
    city_status: CityStatus
    city_services: list[CityService]
    months: list[str]


class PublicMonths(BaseModel):
    months: list[str]
