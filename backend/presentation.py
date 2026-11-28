"""Structured evidence display, kept distinct from the immutable verification verdict."""

from collections import Counter, defaultdict
from datetime import UTC, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select

from .i18n import language, summary_text
from .models import AnalysisJob, Evidence, InvoiceLine, VerificationRun
from .verification import decimal, timestamp
from .views import analysis_view, invoice_view

ZONE = ZoneInfo("Asia/Nicosia")
DEVICE_SERVICE = {
    "Lighting": "lighting",
    "Wastebin": "waste_collection",
    "Camera": "camera",
    "InfoPoints": "info_screen",
}


def moment(ts):
    return datetime.fromtimestamp(ts / 1000, UTC).isoformat() if ts else None


def observed_points(data, keys):
    points = defaultdict(set)
    try:
        capture_limit = int(datetime.fromisoformat(data["captured_at"]).timestamp() * 1000)
    except (ValueError, TypeError, KeyError):
        return points
    raw = [
        *data.get("history", []),
        *({"key": k, **v} for k, v in data.get("latest", {}).items() if isinstance(v, dict)),
    ]
    for item in raw:
        ts = timestamp(item.get("ts"))
        if item.get("key") in keys and ts and ts <= capture_limit:
            points[ts].add(str(item.get("value", "")).strip().upper())
    return points


def states(points, start, end, values):
    selected = {ts: vals for ts, vals in points.items() if start <= ts < end}
    if not selected:
        return "no_data", 0, None
    latest = max(selected)
    vals = selected[latest]
    state = values.get(next(iter(vals)), "no_data") if len(vals) == 1 else "no_data"
    return state, sum(len(v) for v in selected.values()), moment(latest)


def evidence_panel(invoice, items):
    if len(items) != 1:
        return None
    item = items[0]
    data = item.data
    kind = DEVICE_SERVICE.get(data.get("device", {}).get("type"), "other")
    captured = datetime.fromisoformat(data["captured_at"]) if data.get("captured_at") else None
    cutoff = (
        datetime.combine(invoice.period_end + timedelta(days=1), time.min, ZONE)
        if invoice.period_end
        else None
    )
    fresh = any(v.get("fresh") for v in data.get("freshness", {}).values())
    panel = {
        "kind": kind,
        "evidence_ids": [e.id for e in items],
        "captured_at": captured,
        "repair_cutoff": cutoff.astimezone(UTC).isoformat() if cutoff else None,
        "platform_state": "online" if fresh else "unknown",
        "history_complete": bool(data.get("history_complete")),
        "truncated": bool(data.get("window", {}).get("truncated")),
        "rule_supported": kind in {"lighting", "waste_collection"},
        "sla_used": None,
        "nights": [],
        "days": [],
        "pickups": [],
        "fill_series": [],
    }
    if not invoice.period_start or not invoice.period_end or not captured:
        return panel
    start_date = invoice.period_start
    local_capture = captured.astimezone(ZONE)
    observed_night = (
        local_capture.date()
        if local_capture.hour >= 18
        else local_capture.date() - timedelta(days=1)
    )
    last_date = (
        max(invoice.period_end, observed_night) if kind == "lighting" else invoice.period_end
    )
    if (last_date - start_date).days > 93:
        start_date = last_date - timedelta(days=93)
        panel["truncated"] = True
    if kind == "lighting":
        points = observed_points(data, {"last_lamp_status"})
        watts = observed_points(data, {"watts"})
        for day in (
            start_date + timedelta(days=i) for i in range((last_date - start_date).days + 1)
        ):
            lo = datetime.combine(day, time(18), ZONE)
            hi = datetime.combine(day + timedelta(days=1), time(6), ZONE)
            low, high = (
                int(lo.timestamp() * 1000),
                min(int(hi.timestamp() * 1000), int(captured.timestamp() * 1000) + 1),
            )
            state, count, at = states(points, low, high, {"TRUE": "lit", "FALSE": "dark"})
            power = [ts for ts in watts if low <= ts < high and len(watts[ts]) == 1]
            measured_watts = decimal(next(iter(watts[max(power)]))) if power else None
            panel["nights"].append(
                {
                    "night": day.isoformat(),
                    "start_at": lo.astimezone(UTC).isoformat(),
                    "end_at": hi.astimezone(UTC).isoformat(),
                    "state": state,
                    "sample_count": count,
                    "observed_at": at,
                    "watts": str(measured_watts) if measured_watts is not None else None,
                }
            )
    elif kind == "waste_collection":
        low = int(datetime.combine(invoice.period_start, time.min, ZONE).timestamp() * 1000)
        high = int(cutoff.timestamp() * 1000)
        levels = observed_points(data, {"level"})
        for ts, values in sorted(levels.items()):
            level = decimal(next(iter(values))) if len(values) == 1 else None
            if low <= ts < high and level is not None and 0 <= level <= 100:
                panel["fill_series"].append({"ts": moment(ts), "level": str(level)})
        groups = defaultdict(lambda: defaultdict(set))
        for point in data.get("history", []):
            ts = timestamp(point.get("ts"))
            if ts and low <= ts < high and ts <= int(captured.timestamp() * 1000):
                groups[ts][point.get("key")].add(str(point.get("value")))
        for ts, group in sorted(groups.items()):
            if any(
                len(group[k]) != 1
                for k in ("pickup_time", "level_before_pickup", "level_after_pickup")
            ):
                continue
            picked = timestamp(next(iter(group["pickup_time"])))
            before, after = (
                decimal(next(iter(group[k]))) for k in ("level_before_pickup", "level_after_pickup")
            )
            if (
                picked == ts
                and before is not None
                and after is not None
                and 0 <= after < before <= 100
            ):
                panel["pickups"].append(
                    {"ts": moment(ts), "level_before": str(before), "level_after": str(after)}
                )
    elif kind in {"camera", "info_screen"}:
        points = observed_points(
            data, {"connectionState"} if kind == "camera" else {"health", "state"}
        )
        state_values = {
            "CONNECTED": "online",
            "ONLINE": "online",
            "HEALTHY": "online",
            "DISCONNECTED": "offline",
            "OFFLINE": "offline",
            "UNHEALTHY": "offline",
        }
        for day in (
            start_date + timedelta(days=i) for i in range((last_date - start_date).days + 1)
        ):
            lo = datetime.combine(day, time.min, ZONE)
            hi = datetime.combine(day + timedelta(days=1), time.min, ZONE)
            state, count, at = states(
                points, int(lo.timestamp() * 1000), int(hi.timestamp() * 1000), state_values
            )
            panel["days"].append(
                {"date": day.isoformat(), "state": state, "sample_count": count, "observed_at": at}
            )
        if fresh and points:
            values = points[max(points)]
            if len(values) == 1 and state_values.get(next(iter(values))) == "offline":
                panel["platform_state"] = "offline"
    return panel


class InvoicePresenter:
    def __init__(self, financing):
        self.financing = financing

    def view(self, db, invoice, *, actor=None, detail=False):
        result = invoice_view(db, invoice, detail=detail)
        run = db.get(VerificationRun, invoice.latest_run_id) if invoice.latest_run_id else None
        valid_run = run and run.invoice_version == invoice.version
        items = (
            list(db.scalars(select(Evidence).where(Evidence.run_id == run.id))) if valid_run else []
        )
        lines = list(
            db.scalars(
                select(InvoiceLine)
                .where(
                    InvoiceLine.invoice_id == invoice.id,
                    InvoiceLine.invoice_version == invoice.version,
                )
                .order_by(InvoiceLine.position)
            )
        )
        verdicts = (
            {x["line_id"]: x for x in (run.result or {}).get("lines", [])} if valid_run else {}
        )
        counts = Counter(x["verdict"] for x in verdicts.values())
        result["line_counts"] = {k: counts[k] for k in ("confirmed", "not_confirmed", "no_data")}
        result["line_counts"]["pending"] = max(0, len(lines) - sum(counts.values()))
        if result.get("summary") and invoice.verified_cents is not None:
            job = db.scalar(
                select(AnalysisJob)
                .where(AnalysisJob.invoice_id == invoice.id)
                .order_by(AnalysisJob.created_at.desc(), AnalysisJob.id.desc())
                .limit(1)
            )
            localized = (
                analysis_view(job)
                if job
                and job.invoice_version == invoice.version
                and job.run_id == invoice.latest_run_id
                and job.status == "completed"
                else {}
            )
            result["summary"] = localized.get("summary") or summary_text(
                result["amount"],
                result["verified_amount"],
                result["line_counts"],
                result["currency"],
            )
            result["summary_language"] = language()
            result["summary_source"] = localized.get("summary_source") or "rules"
        result["line_verdicts"] = [
            {
                "line_id": line.id,
                "device_id": line.device_id,
                "verdict": verdicts.get(line.id, {}).get("verdict"),
            }
            for line in lines
        ]
        kinds = sorted(
            {DEVICE_SERVICE.get(e.data.get("device", {}).get("type"), "other") for e in items}
        ) or ["other"]
        result["service_types"] = kinds
        result["service_type"] = kinds[0] if len(kinds) == 1 else "mixed"
        offer = self.financing.offer(db, invoice)
        result["financing"] = self.financing.view(db, offer, invoice) if offer else None
        result["financed"] = bool(
            offer and offer.status in {"accepted", "paid", "repaid", "unknown"}
        )
        withheld = actor and actor.role == "contractor" and invoice.state == "received"
        result["verification_withheld"] = bool(withheld)
        if detail:
            grouped = defaultdict(list)
            for item in items:
                grouped[item.line_id].append(item)
            for line in result["lines"]:
                line["evidence_panel"] = evidence_panel(invoice, grouped[line["id"]])
        if withheld:
            result.update(
                verified_amount=None,
                summary=None,
                verification_status="withheld",
                latest_run_id=None,
                summary_language=None,
                summary_source=None,
                line_counts=None,
                line_verdicts=[],
                financing=None,
            )
            if result["status"] in {"fully_verified", "needs_review", "awaiting_verification"}:
                result["status"] = "received"
            if detail:
                result.update(analysis=None, verification=None)
                for line in result["lines"]:
                    line.update(verification=None, evidence_panel=None)
                result["events"] = [
                    e for e in result["events"] if e["kind"] in {"received", "created"}
                ]
        return result
