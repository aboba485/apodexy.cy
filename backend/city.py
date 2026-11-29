"""Catalogue-wide device counts per service, kept as a saved snapshot.

This is a different measure from ``city_status`` (devices saved as invoice evidence). It
counts every device the sensor provider lists for the four verified services and sorts each
one by its own latest telemetry. It judges no invoice line and feeds no verdict.

The same snapshot keeps each device with the provider's coordinates and its state, for the
map of the workspaces. Counts and devices are saved in one transaction, so they always agree.

The worker takes the snapshot. A GET only reads the saved rows: rendering a header or the
public page never calls the provider.
"""

import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import delete, select

from .models import CityDeviceSnapshot, CityServiceSnapshot, Invoice, InvoiceLine, now
from .presentation import DEVICE_SERVICE
from .verification import timestamp
from .views import iso

logger = logging.getLogger(__name__)
ZONE = ZoneInfo("Asia/Nicosia")
SERVICE_ORDER = ("lighting", "waste_collection", "camera", "info_screen")
WORKERS = 8
# A provider outage must not be saved as a silent city: a refresh in which more than this
# share of device reads failed is discarded and the previous snapshot stays.
MAX_FAILED_SHARE = 0.05
# A night must be this old before lamps are judged by it; until then the previous night counts.
NIGHT_SETTLE = timedelta(hours=2)


def last_night(moment):
    """The night lamps are judged by, as (start, end): 18:00-06:00 Asia/Nicosia.

    The current night once it is two hours old (up to ``moment``), otherwise the previous one.
    """
    local = moment.astimezone(ZONE)
    evening = datetime.combine(local.date(), time(18), ZONE)
    if local < evening + NIGHT_SETTLE:
        evening -= timedelta(days=1)
    return evening, min(evening + timedelta(hours=12), local)


def _sample(latest, key):
    sample = latest.get(key)
    return sample if isinstance(sample, dict) else {}


def _text(sample):
    return str(sample.get("value", "")).strip().lower()


def _coordinate(value, limit):
    """A provider coordinate, or None when it is missing or not a place on Earth."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return float(value) if -limit <= value <= limit else None


def _fresh(sample, now_ms, fresh_ms):
    ts = timestamp(sample.get("ts"))
    return ts is not None and 0 <= now_ms - ts <= fresh_ms


def reporting_state(device_type, latest, now_ms, fresh_ms):
    """active / faulty / silent for a bin, a camera or an info screen, from its latest telemetry.

    Silent means no fresh reading of the one indicator that matters for the device type.
    Faulty means a fresh reading that says the device is not working. Nothing is inferred.
    """
    if device_type == "Wastebin":
        return "active" if _fresh(_sample(latest, "level"), now_ms, fresh_ms) else "silent"
    if device_type == "Camera":
        sample = _sample(latest, "connectionState")
        if not _fresh(sample, now_ms, fresh_ms):
            return "silent"
        return "active" if _text(sample) == "connected" else "faulty"
    if device_type == "InfoPoints":
        sample = next((s for s in (_sample(latest, "state"), _sample(latest, "health")) if s), {})
        if not _fresh(sample, now_ms, fresh_ms):
            return "silent"
        return "active" if _text(sample) == "healthy" else "faulty"
    raise ValueError(f"No reporting rule for device type {device_type!r}")


def lamp_state(sensors, name, latest, moment):
    """active (lit) / faulty (dark) / silent for a street light, by its last reading of the night.

    Lamps are off by day by design, so the latest reading alone would call every lamp dark
    at noon. The last reading inside the night window decides; none means silent.
    """
    start, end = last_night(moment)
    start_ms, end_ms = int(start.timestamp() * 1000), int(end.timestamp() * 1000)
    sample = _sample(latest, "last_lamp_status")
    ts = timestamp(sample.get("ts"))
    if ts is None or ts < start_ms:
        # The latest reading is the newest there is: nothing can lie inside the window.
        return "silent"
    if ts > end_ms:
        points = [
            point
            for point in sensors.get_history(name, start_ms, end_ms, ["last_lamp_status"])
            if point.get("key") == "last_lamp_status" and timestamp(point.get("ts")) is not None
        ]
        if not points:
            return "silent"
        sample = max(points, key=lambda point: timestamp(point["ts"]))
    value = _text(sample)
    return "active" if value == "true" else "faulty" if value == "false" else "silent"


class CitySnapshotService:
    def __init__(self, sessions, sensors, settings):
        self.sessions, self.sensors, self.settings = sessions, sensors, settings
        self.origin = "synthetic_demo" if settings.smart_city_mode == "demo" else "smart_nicosia"

    def due(self):
        minutes = self.settings.city_snapshot_minutes
        if minutes <= 0:
            return False
        with self.sessions() as db:
            latest = db.scalar(
                select(CityServiceSnapshot.checked_at)
                .order_by(CityServiceSnapshot.checked_at.desc())
                .limit(1)
            )
        if latest is None:
            return True
        if latest.tzinfo is None:
            latest = latest.replace(tzinfo=UTC)
        return now() - latest >= timedelta(minutes=minutes)

    def refresh_if_due(self):
        return self.refresh() if self.due() else None

    def _state(self, device, moment):
        latest = self.sensors.get_latest(device["name"])
        if device["type"] == "Lighting":
            return lamp_state(self.sensors, device["name"], latest, moment)
        return reporting_state(
            device["type"],
            latest,
            int(moment.timestamp() * 1000),
            self.settings.sensor_freshness_hours * 3_600_000,
        )

    def refresh(self):
        """Read every catalogue device of the four services once; save counts and devices."""
        moment = now()
        devices = [
            device
            for device in self.sensors.list_devices()
            if device.get("type") in DEVICE_SERVICE and device.get("name")
        ]

        def read(device):
            try:
                return self._state(device, moment)
            except Exception:
                logger.debug("City snapshot: no reading for %s", device["name"])
                return None

        with ThreadPoolExecutor(max_workers=WORKERS) as pool:
            states = list(pool.map(read, devices))
        failed = states.count(None)
        if failed > len(devices) * MAX_FAILED_SHARE:
            logger.warning(
                "City snapshot discarded: %s of %s device reads failed", failed, len(devices)
            )
            return None
        counts = {
            service: {"total": 0, "active": 0, "faulty": 0, "silent": 0}
            for service in SERVICE_ORDER
        }
        for device, state in zip(devices, states, strict=True):
            bucket = counts[DEVICE_SERVICE[device["type"]]]
            bucket["total"] += 1
            # Within the tolerance above, a device that could not be read counts as silent.
            bucket[state or "silent"] += 1
        with self.sessions() as db:
            for service, values in counts.items():
                row = db.get(CityServiceSnapshot, service)
                if row is None:
                    row = CityServiceSnapshot(service_type=service)
                    db.add(row)
                row.total, row.active = values["total"], values["active"]
                row.faulty, row.silent = values["faulty"], values["silent"]
                row.checked_at, row.origin = moment, self.origin
            # The devices of this snapshot replace those of the last one: a device the
            # provider no longer lists must not stay on the map.
            db.execute(delete(CityDeviceSnapshot))
            saved = {}
            for device, state in zip(devices, states, strict=True):
                # A name listed twice is one device; the last listing wins, as in a lookup.
                saved[str(device["name"])] = CityDeviceSnapshot(
                    name=str(device["name"]),
                    service_type=DEVICE_SERVICE[device["type"]],
                    lat=_coordinate(device.get("lat"), 90),
                    lon=_coordinate(device.get("lon"), 180),
                    state=state or "silent",
                )
            db.add_all(saved.values())
            db.commit()
        logger.info("City snapshot saved: %s devices, %s unread", len(devices), failed)
        return counts


def city_services(db):
    """The saved snapshot, one entry per service in display order. Empty until the first one."""
    rows = {row.service_type: row for row in db.scalars(select(CityServiceSnapshot))}
    return [
        {
            "service_type": service,
            "scope": "provider_catalogue_snapshot",
            "origin": rows[service].origin,
            "total": rows[service].total,
            "active": rows[service].active,
            "faulty": rows[service].faulty,
            "silent": rows[service].silent,
            "checked_at": iso(rows[service].checked_at),
        }
        for service in SERVICE_ORDER
        if service in rows
    ]


def city_devices(db, contractor_key=None):
    """The devices of the saved snapshot that have a position, for the map of a workspace.

    Read-only, like ``city_services``, and taken at the same moment. A device the provider
    lists without coordinates cannot be drawn: it is counted in ``unlocated``, not dropped
    silently.

    Without ``contractor_key`` it is the whole catalogue. With one it is that contractor's
    worklist: the devices the current version of their invoices names whose own telemetry
    does not say they work (faulty or silent). A device no invoice of theirs names is not
    theirs to see here, whatever its state.
    """
    latest = db.scalar(
        select(CityServiceSnapshot).order_by(CityServiceSnapshot.checked_at.desc()).limit(1)
    )
    query = select(CityDeviceSnapshot)
    if contractor_key is not None:
        invoiced = (
            select(InvoiceLine.device_id)
            .join(Invoice, Invoice.id == InvoiceLine.invoice_id)
            .where(
                Invoice.contractor_key == contractor_key,
                InvoiceLine.invoice_version == Invoice.version,
                InvoiceLine.device_id.is_not(None),
            )
        )
        query = query.where(
            CityDeviceSnapshot.name.in_(invoiced), CityDeviceSnapshot.state != "active"
        )
    rows = list(
        db.scalars(query.order_by(CityDeviceSnapshot.service_type, CityDeviceSnapshot.name))
    )
    located = [row for row in rows if row.lat is not None and row.lon is not None]
    return {
        "scope": "provider_catalogue_snapshot"
        if contractor_key is None
        else "contractor_invoiced_not_working",
        "origin": latest.origin if latest else None,
        "checked_at": iso(latest.checked_at) if latest else None,
        "unlocated": len(rows) - len(located),
        "items": [
            {
                "name": row.name,
                "service_type": row.service_type,
                "lat": row.lat,
                "lon": row.lon,
                "state": row.state,
            }
            for row in located
        ],
    }
