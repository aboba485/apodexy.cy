from datetime import datetime, time, timedelta
from decimal import Decimal
from uuid import uuid4
from zoneinfo import ZoneInfo

from sqlalchemy import and_, or_, select, update

from .errors import DomainError, UpstreamError
from .integrations.smart_nicosia import SmartNicosiaError
from .models import Evidence, Invoice, VerificationRun, now
from .normalization import fingerprint, money
from .repository import add_event, current_lines, require_invoice, require_version
from .views import run_view

METRICS = {
    "Lighting": ["last_lamp_status", "state", "level"],
    "Wastebin": ["level", "pickup_time", "level_before_pickup", "level_after_pickup"],
    "Camera": ["connectionState"],
    "InfoPoints": ["health", "state"],
}


class EvidenceService:
    def __init__(self, sessions, sensors, settings):
        self.sessions, self.sensors, self.settings = sessions, sensors, settings

    def enqueue(self, invoice_id, version, actor):
        with self.sessions() as db:
            invoice = require_invoice(db, invoice_id)
            require_version(invoice, version)
            if (
                invoice.state != "received"
                or invoice.pending_operation_id
                or invoice.source_conflict
            ):
                raise DomainError(
                    "invoice_locked", "Evidence can be collected only before a decision"
                )
            previous = (
                db.get(VerificationRun, invoice.latest_run_id) if invoice.latest_run_id else None
            )
            if previous and previous.status in {"queued", "collecting"}:
                return previous.id
            if previous and previous.status == "ready":
                previous.status = "superseded"
            run = VerificationRun(invoice_id=invoice.id, invoice_version=version, status="queued")
            db.add(run)
            db.flush()
            claimed = db.execute(
                update(Invoice)
                .where(
                    Invoice.id == invoice_id,
                    Invoice.version == version,
                    Invoice.latest_run_id == invoice.latest_run_id,
                    Invoice.pending_operation_id.is_(None),
                    Invoice.state == "received",
                    Invoice.revision == invoice.revision,
                )
                .values(
                    latest_run_id=run.id,
                    verification_status="pending",
                    verified_cents=None,
                    summary=None,
                    revision=Invoice.revision + 1,
                )
            )
            if claimed.rowcount != 1:
                raise DomainError("invoice_busy", "Another request changed this invoice")
            add_event(db, invoice.id, "evidence_requested", actor, run_id=run.id, version=version)
            db.commit()
            return run.id

    def collect(self, run_id, heartbeat=None):
        lease_token = str(uuid4())
        with self.sessions() as db:
            claimed = db.execute(
                update(VerificationRun)
                .where(
                    VerificationRun.id == run_id,
                    or_(
                        VerificationRun.status == "queued",
                        and_(
                            VerificationRun.status == "collecting",
                            VerificationRun.lease_until < now(),
                        ),
                    ),
                )
                .values(
                    status="collecting",
                    lease_token=lease_token,
                    lease_until=now() + timedelta(minutes=15),
                )
            )
            if claimed.rowcount != 1:
                db.rollback()
                return
            run = db.get(VerificationRun, run_id)
            invoice = require_invoice(db, run.invoice_id)
            lines = current_lines(db, invoice)
            start, end = invoice.period_start, invoice.period_end
            version = invoice.version
            db.commit()
        try:
            devices = {d["name"]: d for d in self.sensors.list_devices()}
        except (SmartNicosiaError, UpstreamError):
            devices = None
        try:
            cache = {}
            for line in lines:
                if line.device_id not in cache:
                    cache[line.device_id] = self._snapshot(line.device_id, devices, start, end)
                    if heartbeat:
                        heartbeat()
                    with self.sessions() as db:
                        renewed = db.execute(
                            update(VerificationRun)
                            .where(
                                VerificationRun.id == run_id,
                                VerificationRun.lease_token == lease_token,
                            )
                            .values(lease_until=now() + timedelta(minutes=15))
                        )
                        if renewed.rowcount != 1:
                            return
                        db.commit()
            with self.sessions() as db:
                run = db.get(VerificationRun, run_id)
                invoice = require_invoice(db, run.invoice_id)
                if run.lease_token != lease_token:
                    return
                if (
                    invoice.version != version
                    or invoice.latest_run_id != run.id
                    or run.status != "collecting"
                ):
                    run.status = "superseded"
                else:
                    for line in lines:
                        status, snapshot = cache[line.device_id]
                        db.add(
                            Evidence(
                                run_id=run.id,
                                line_id=line.id,
                                device_id=line.device_id,
                                status=status,
                                data=snapshot,
                            )
                        )
                    run.status = "ready"
                    add_event(db, invoice.id, "evidence_ready", "system", run_id=run.id)
                run.lease_token, run.lease_until = None, None
                db.commit()
        except Exception:
            with self.sessions() as db:
                run = db.get(VerificationRun, run_id)
                if run and run.status == "collecting" and run.lease_token == lease_token:
                    run.status = "failed"
                    run.lease_token, run.lease_until = None, None
                    add_event(db, run.invoice_id, "evidence_failed", "system", run_id=run.id)
                    db.commit()
            raise

    def _snapshot(self, device_id, devices, start, end):
        captured = now()
        data = {
            "origin": "synthetic_demo"
            if self.settings.smart_city_mode == "demo"
            else "smart_nicosia",
            "captured_at": captured.isoformat(),
            "latest": {},
            "history": [],
            "freshness": {},
            "history_complete": False,
        }
        if not device_id:
            return "mapping_required", data
        if devices is None:
            return "unavailable", data
        device = devices.get(device_id)
        if device is None:
            return "device_not_found", data
        data["device"] = device
        keys = METRICS.get(device["type"])
        if keys is None:
            return "unsupported_device_type", data
        data["requested_keys"] = keys
        try:
            data["latest"] = self.sensors.get_latest(device_id, keys)
            now_ms = int(captured.timestamp() * 1000)
            for key in keys:
                ts = data["latest"].get(key, {}).get("ts")
                age = (now_ms - ts) if ts is not None else None
                data["freshness"][key] = {
                    "ts": ts,
                    "age_ms": age,
                    "fresh": age is not None
                    and 0 <= age <= self.settings.sensor_freshness_hours * 3_600_000,
                }
            if not start or not end:
                return "period_required", data
            if start and end:
                zone = ZoneInfo("Asia/Nicosia")
                # Lighting can be checked days after repair: collect through capture time.
                # Other rules retain their period-based event window.
                lo = datetime.combine(start, time.min, zone)
                hi = (
                    captured
                    if device["type"] == "Lighting"
                    else min(datetime.combine(end + timedelta(days=2), time.min, zone), captured)
                )
                original_lo = lo
                lo = max(lo, hi - timedelta(days=self.settings.max_evidence_days))
                data["window"] = {
                    "start_ms": int(lo.timestamp() * 1000),
                    "end_ms": int(hi.timestamp() * 1000),
                    "truncated": lo > original_lo,
                    "timezone": "Asia/Nicosia",
                    "includes_post_period_day": True,
                    "observations_through_capture": device["type"] == "Lighting",
                }
                if lo <= hi:
                    data["history"] = self.sensors.get_history(
                        device_id, data["window"]["start_ms"], data["window"]["end_ms"], keys
                    )
                    data["history_complete"] = lo == original_lo
            # No alarms: the endpoint cannot provide a complete period of evidence.
        except (SmartNicosiaError, UpstreamError):
            return "unavailable", data
        return ("collected" if data["latest"] or data["history"] else "no_data"), data

    def submit_result(self, run_id, result, actor):
        payload = result.model_dump(mode="json")
        digest = fingerprint(payload)
        with self.sessions() as db:
            run = db.get(VerificationRun, run_id)
            if run is None:
                raise DomainError("run_not_found", "Verification run not found", 404)
            invoice = require_invoice(db, run.invoice_id)
            require_version(invoice, result.version)
            if invoice.latest_run_id != run.id or run.invoice_version != invoice.version:
                raise DomainError("superseded_run", "This snapshot is no longer current")
            if run.status == "completed":
                if run.result_hash != digest:
                    raise DomainError("result_conflict", "A different result is already stored")
                return run_view(db, run)
            if run.status != "ready" or invoice.state != "received" or invoice.pending_operation_id:
                raise DomainError("run_not_ready", "A current ready snapshot is required")
            if invoice.source_conflict:
                raise DomainError(
                    "source_changed", "Resolve the changed source before verification"
                )
            lines = {line.id: line for line in current_lines(db, invoice)}
            if len(result.lines) != len(lines) or {r.line_id for r in result.lines} != set(lines):
                raise DomainError(
                    "incomplete_result", "Exactly one verdict per invoice line is required", 422
                )
            evidence = {
                e.id: e for e in db.scalars(select(Evidence).where(Evidence.run_id == run.id))
            }
            verified = 0
            for verdict in result.lines:
                line = lines[verdict.line_id]
                for evidence_id in verdict.evidence_ids:
                    item = evidence.get(evidence_id)
                    if item is None or item.line_id != line.id:
                        raise DomainError(
                            "invalid_evidence", "Evidence must belong to this run and line", 422
                        )
                    if verdict.verdict != "no_data" and item.status != "collected":
                        raise DomainError(
                            "missing_evidence", "Unavailable data can only support no_data", 422
                        )
                    if (
                        verdict.verdict != "no_data"
                        and (item.data.get("device") or {}).get("type") == "Lighting"
                    ):
                        freshness = item.data.get("freshness", {}).get("last_lamp_status", {})
                        if not freshness.get("fresh"):
                            raise DomainError(
                                "stale_evidence", "Stale lamp readings require no_data", 422
                            )
                    if verdict.verdict == "confirmed":
                        if not item.data.get("history_complete"):
                            raise DomainError(
                                "incomplete_history",
                                "Confirmation requires an untruncated period snapshot",
                                422,
                            )
                        if (item.data.get("device") or {}).get("type") == "Lighting":
                            if Decimal(line.quantity) != 1:
                                raise DomainError(
                                    "ambiguous_quantity",
                                    "Light repair requires one line per device",
                                    422,
                                )
                            if (
                                sum(other.device_id == line.device_id for other in lines.values())
                                > 1
                            ):
                                raise DomainError(
                                    "duplicate_device",
                                    "One light-repair line per device is required",
                                    422,
                                )
                if verdict.verdict == "confirmed":
                    verified += line.amount_cents
            # Both built-in and external agents are bound by the same deterministic rules.
            from .verification import evaluate

            expected, _ = evaluate(
                invoice,
                list(lines.values()),
                list(evidence.values()),
                self.settings.sensor_freshness_hours,
            )
            expected_verdicts = {item.line_id: item.verdict for item in expected.lines}
            if any(item.verdict != expected_verdicts[item.line_id] for item in result.lines):
                raise DomainError(
                    "rule_mismatch", "Verdicts must match the deterministic sensor rules", 422
                )
            # CAS makes an old agent response unable to overwrite a concurrent human decision.
            updated = db.execute(
                update(Invoice)
                .where(
                    Invoice.id == invoice.id,
                    Invoice.version == result.version,
                    Invoice.latest_run_id == run.id,
                    Invoice.state == "received",
                    Invoice.pending_operation_id.is_(None),
                    Invoice.revision == invoice.revision,
                )
                .values(
                    verified_cents=verified,
                    summary=result.summary,
                    revision=Invoice.revision + 1,
                    verification_status="fully_verified"
                    if all(r.verdict == "confirmed" for r in result.lines)
                    else "needs_review",
                )
            )
            if updated.rowcount != 1:
                raise DomainError("invoice_busy", "Invoice changed during verification")
            run.status, run.result, run.result_hash, run.completed_at = (
                "completed",
                payload,
                digest,
                now(),
            )
            add_event(
                db, invoice.id, "verified", actor, run_id=run.id, verified_amount=money(verified)
            )
            db.commit()
            return run_view(db, run)
