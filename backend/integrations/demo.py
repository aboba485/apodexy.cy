"""Explicitly synthetic demo providers. Remote invoice/payment state survives restart."""

from copy import deepcopy
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import uuid4
from zoneinfo import ZoneInfo

from sqlalchemy import select

from backend.errors import UpstreamError
from backend.models import DemoDocument


def demo_invoice():
    today = datetime.now(ZoneInfo("Asia/Nicosia")).date()
    return {
        "id": "demo-lighting-001",
        "invoiceNumber": "DEMO-2026-0042",
        "status": "WaitingApproval",
        "currency": "EUR",
        "totalAmount": "850.00",
        "seller": {
            "name": "Apodeixi Demo Lighting Services Ltd",
            "tin": "17852948P",
            "vat": "CY19246761Y",
            "registrationNumber": "HE347067",
        },
        "buyer": {
            "name": "Apodeixi Demo Nicosia Municipality (Test)",
            "tin": "11496656Q",
            "vat": "CY18939427E",
            "registrationNumber": "HE722417",
        },
        "contractNumber": "DEMO-LIGHTING-01",
        "origin": "synthetic_demo",
        "deliveryDetails": {
            "period": {
                "startDate": (today - timedelta(days=2)).isoformat(),
                "endDate": (today - timedelta(days=1)).isoformat(),
            }
        },
        "lineItems": [
            {
                "code": f"DEMO-L{i:02}",
                "description": f"Repair demo lamp {i}",
                "quantity": 1,
                "price": "85.00",
                "unit": "Activity",
            }
            for i in range(1, 11)
        ],
        "payments": [],
    }


class DemoJinius:
    def __init__(self, sessions, *, seed=True):
        """``seed`` adds the demo invoice. It names synthetic devices (DEMO-L01...), so a profile
        with real sensors must not seed it: it would be an invoice on lamps that do not exist."""
        self.sessions = sessions
        if not seed:
            return
        with sessions() as db:
            if db.get(DemoDocument, "demo-lighting-001") is None:
                db.add(DemoDocument(id="demo-lighting-001", raw=demo_invoice()))
                db.commit()

    def close(self):
        pass

    def list_payable(self, modified_after=None):
        with self.sessions() as db:
            return [
                deepcopy(doc.raw)
                for doc in db.scalars(select(DemoDocument))
                if doc.raw["status"] == "WaitingApproval"
            ]

    def get_invoice(self, external_id, role="municipality"):
        with self.sessions() as db:
            doc = db.get(DemoDocument, external_id)
            if doc is None:
                raise UpstreamError("Demo invoice not found", status=404)
            return deepcopy(doc.raw)

    def create_invoice(self, payload):
        raw = deepcopy(payload)
        raw.update(id=str(uuid4()), status="WaitingApproval", payments=[], origin="synthetic_demo")
        with self.sessions() as db:
            db.add(DemoDocument(id=raw["id"], raw=raw))
            db.commit()
        return raw

    def _update_status(self, external_id, status):
        with self.sessions() as db:
            doc = db.get(DemoDocument, external_id)
            raw = deepcopy(doc.raw)
            raw["status"] = status
            doc.raw = raw
            db.commit()
        return raw

    def approve(self, external_id):
        return self._update_status(external_id, "Approved")

    def reject(self, external_id, reason):
        return self._update_status(external_id, "Rejected")

    def pay(
        self, external_id, amount, *, payee="contractor", financing_offer_id=None, reference=None
    ):
        with self.sessions() as db:
            doc = db.get(DemoDocument, external_id)
            raw = deepcopy(doc.raw)
            if raw["status"] != "Approved":
                raise UpstreamError("Demo invoice is not approved", status=409)
            payment = {
                "id": str(uuid4()),
                "paymentAmount": amount,
                "status": "Completed",
                "reference": reference or f"DEMO-{uuid4().hex[:12]}",
                "origin": "synthetic_demo",
                "payee": payee,
                "financing_offer_id": financing_offer_id,
            }
            raw["payments"].append(payment)
            total = sum(
                Decimal(p["paymentAmount"]) for p in raw["payments"] if p["status"] == "Completed"
            )
            if total >= Decimal(str(raw["totalAmount"])):
                raw["status"] = "Paid"
            doc.raw = raw
            db.commit()
        return payment


class DemoSensors:
    """Eight healthy lamps, one off, one with no data. No verification verdicts."""

    def list_devices(self, device_type=None):
        devices = [
            {"name": f"DEMO-L{i:02}", "type": "Lighting", "lat": 35.17, "lon": 33.36 + i / 10000}
            for i in range(1, 11)
        ]
        devices.append({"name": "DEMO-B01", "type": "Wastebin", "lat": 35.17, "lon": 33.36})
        return [d for d in devices if device_type is None or d["type"] == device_type]

    def get_latest(self, name, keys=None):
        if name == "DEMO-L10" or name not in {d["name"] for d in self.list_devices()}:
            return {}
        ts = int((datetime.now(UTC) - timedelta(minutes=5)).timestamp() * 1000)
        if name == "DEMO-B01":
            values = {"level": {"value": "8", "ts": ts}}
        else:
            values = {
                "last_lamp_status": {"value": "False" if name == "DEMO-L09" else "True", "ts": ts}
            }
        return {key: value for key, value in values.items() if keys is None or key in keys}

    def get_history(self, name, start_ms, end_ms, keys):
        if name == "DEMO-B01":
            event = self.get_pickups(name, start_ms, end_ms)[0]
            values = {
                "pickup_time": str(event["ts"]),
                "level_before_pickup": "73",
                "level_after_pickup": "8",
                "level": "8",
            }
            return [
                {"key": key, "ts": event["ts"], "value": value}
                for key, value in values.items()
                if key in keys
            ]
        latest = self.get_latest(name, keys)
        # Explicit synthetic night readings, not an invented reconstruction of real telemetry.
        zone = ZoneInfo("Asia/Nicosia")
        start_day = datetime.fromtimestamp(start_ms / 1000, zone).date()
        end_day = datetime.fromtimestamp(end_ms / 1000, zone).date()
        repair = datetime.combine(datetime.now(zone).date(), datetime.min.time(), zone)
        times = {start_ms, end_ms}
        for offset in range(min(94, (end_day - start_day).days + 1)):
            day = start_day + timedelta(days=offset)
            for hour in (5, 19):
                sample = datetime.combine(day, datetime.min.time(), zone) + timedelta(hours=hour)
                instant = int(sample.timestamp() * 1000)
                if start_ms <= instant <= end_ms:
                    times.add(instant)
        return [
            {
                "key": key,
                "ts": ts,
                "value": (
                    "False"
                    if key == "last_lamp_status" and ts < repair.timestamp() * 1000
                    else value["value"]
                ),
            }
            for key, value in latest.items()
            for ts in sorted(times)
        ]

    def get_attributes(self, name):
        return {}

    def get_pickups(self, name, start_ms, end_ms):
        if name != "DEMO-B01":
            return []
        return [{"ts": (start_ms + end_ms) // 2, "level_before": 73, "level_after": 8}]
