"""Read-only sensor inspection, independently of invoices and Jinius credentials."""

from datetime import UTC, date, datetime, time, timedelta
from typing import Any, Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel

from .api_models import DeviceOut
from .errors import DomainError
from .models import now

ZONE = ZoneInfo("Asia/Nicosia")


class SampleOut(BaseModel):
    value: Any
    ts: int | None
    recorded_at: datetime | None
    age_ms: int | None
    fresh: bool


class LatestOut(BaseModel):
    device: DeviceOut
    origin: Literal["synthetic_demo", "smart_nicosia"]
    captured_at: datetime
    status: Literal["available", "no_data"]
    telemetry: dict[str, SampleOut]


class WindowOut(BaseModel):
    start_date: date
    end_date: date
    start_ms: int
    end_ms: int
    timezone: str


class HistoryItem(BaseModel):
    key: str
    ts: int | None
    recorded_at: datetime | None
    value: Any


class HistoryOut(BaseModel):
    device: DeviceOut
    origin: Literal["synthetic_demo", "smart_nicosia"]
    window: WindowOut
    items: list[HistoryItem]
    total: int


class PickupItem(BaseModel):
    ts: int
    recorded_at: datetime
    level_before: int | None
    level_after: int | None


class PickupsOut(BaseModel):
    device: DeviceOut
    origin: Literal["synthetic_demo", "smart_nicosia"]
    window: WindowOut
    items: list[PickupItem]
    total: int


def recorded_at(ts):
    return datetime.fromtimestamp(ts / 1000, UTC) if ts is not None else None


def query_window(start_date, end_date, max_days):
    today = datetime.now(ZONE).date()
    end_date = end_date or today
    start_date = start_date or end_date - timedelta(days=29)
    if start_date > end_date or end_date > today:
        raise DomainError("invalid_window", "Use ordered dates no later than today", 422)
    if (end_date - start_date).days + 1 > max_days:
        raise DomainError("window_too_large", f"Request at most {max_days} days at once", 422)
    start = datetime.combine(start_date, time.min, ZONE)
    end = min(datetime.combine(end_date + timedelta(days=1), time.min, ZONE), now())
    return {
        "start_date": start_date,
        "end_date": end_date,
        "start_ms": int(start.timestamp() * 1000),
        "end_ms": int(end.timestamp() * 1000) - 1,
        "timezone": "Asia/Nicosia",
    }


def register_sensor_routes(app, sensors, settings, authenticate):
    router = APIRouter(tags=["smart city"], dependencies=[Depends(authenticate)])
    origin = "synthetic_demo" if settings.smart_city_mode == "demo" else "smart_nicosia"

    def device(device_id):
        item = next((item for item in sensors.list_devices() if item["name"] == device_id), None)
        if item is None:
            raise DomainError(
                "device_not_found", "Device not found in the current sensor catalog", 404
            )
        return item

    @router.get("/api/devices/{device_id}/latest", response_model=LatestOut)
    def latest(device_id: str, keys: str | None = Query(None, max_length=1000)):
        item = device(device_id)
        selected = [key.strip() for key in keys.split(",") if key.strip()] if keys else None
        raw = sensors.get_latest(device_id, selected)
        captured = now()
        now_ms = int(captured.timestamp() * 1000)
        samples = {}
        for key, value in raw.items():
            ts = value.get("ts")
            age = now_ms - ts if ts is not None else None
            samples[key] = {
                "value": value["value"],
                "ts": ts,
                "recorded_at": recorded_at(ts),
                "age_ms": age,
                "fresh": age is not None
                and 0 <= age <= settings.sensor_freshness_hours * 3_600_000,
            }
        return {
            "device": item,
            "origin": origin,
            "captured_at": captured,
            "status": "available" if samples else "no_data",
            "telemetry": samples,
        }

    @router.get("/api/devices/{device_id}/history", response_model=HistoryOut)
    def history(
        device_id: str,
        keys: str = Query(min_length=1, max_length=1000),
        start_date: date | None = None,
        end_date: date | None = None,
    ):
        item = device(device_id)
        selected = [key.strip() for key in keys.split(",") if key.strip()]
        if not selected:
            raise DomainError("keys_required", "Select at least one telemetry key", 422)
        window = query_window(start_date, end_date, settings.max_evidence_days)
        rows = sensors.get_history(device_id, window["start_ms"], window["end_ms"], selected)
        return {
            "device": item,
            "origin": origin,
            "window": window,
            "total": len(rows),
            "items": [{**row, "recorded_at": recorded_at(row["ts"])} for row in rows],
        }

    @router.get("/api/devices/{device_id}/pickups", response_model=PickupsOut)
    def pickups(device_id: str, start_date: date | None = None, end_date: date | None = None):
        item = device(device_id)
        if item["type"] != "Wastebin":
            raise DomainError(
                "not_a_wastebin", "Pickup history is available for Wastebin devices", 422
            )
        window = query_window(start_date, end_date, settings.max_evidence_days)
        rows = sensors.get_pickups(device_id, window["start_ms"], window["end_ms"])
        return {
            "device": item,
            "origin": origin,
            "window": window,
            "total": len(rows),
            "items": [{**row, "recorded_at": recorded_at(row["ts"])} for row in rows],
        }

    app.include_router(router)
