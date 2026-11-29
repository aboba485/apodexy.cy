"""Server-side monthly aggregates with explicit work-month versus payment-month semantics."""

from collections import defaultdict
from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo

from sqlalchemy import and_, or_, select

from .city import city_services
from .errors import DomainError
from .i18n import language
from .models import (
    Evidence,
    Invoice,
    InvoiceLine,
    InvoicePublication,
    PublishedPayment,
    SyncState,
    VerificationRun,
    now,
)
from .normalization import cents, first, money
from .views import iso

ZONE = ZoneInfo("Asia/Nicosia")


def month_value(month):
    month = month or now().astimezone(ZONE).strftime("%Y-%m")
    try:
        if len(month) != 7 or datetime.strptime(month, "%Y-%m").strftime("%Y-%m") != month:
            raise ValueError
    except ValueError:
        raise DomainError("invalid_month", "Use a calendar month in YYYY-MM format", 422) from None
    return month


def month_bounds(month):
    year, number = map(int, month_value(month).split("-"))
    if not 1970 <= year <= 9998:
        raise DomainError("invalid_month", "Calendar month is outside the supported range", 422)
    start = date(year, number, 1)
    end = date(year + (number == 12), number % 12 + 1, 1)
    return start, end


def month_condition(month):
    start, end = month_bounds(month)
    lo, hi = (datetime.combine(d, datetime.min.time(), ZONE).astimezone(UTC) for d in (start, end))
    return or_(
        and_(Invoice.period_end >= start, Invoice.period_end < end),
        and_(Invoice.period_end.is_(None), Invoice.created_at >= lo, Invoice.created_at < hi),
    )


def city_status(db, settings):
    current = now()
    seen = {}
    checked = None
    for item in db.scalars(
        select(Evidence).order_by(Evidence.captured_at.desc(), Evidence.id).limit(1000)
    ):
        if not item.device_id or item.device_id in seen:
            continue
        checked = checked or item.captured_at
        latest = item.data.get("latest", {})
        fresh = False
        for sample in latest.values():
            ts = sample.get("ts") if isinstance(sample, dict) else None
            if isinstance(ts, int) and not isinstance(ts, bool):
                age = current.timestamp() * 1000 - ts
                fresh |= 0 <= age <= settings.sensor_freshness_hours * 3_600_000
        seen[item.device_id] = fresh
    fresh = sum(seen.values())
    return {
        "state": "unknown"
        if not seen
        else "operational"
        if fresh == len(seen)
        else "degraded"
        if fresh
        else "unavailable",
        "observed_devices": len(seen),
        "fresh_devices": fresh,
        "stale_or_missing_devices": len(seen) - fresh,
        "checked_at": iso(checked),
        "scope": "saved_observed_devices",
    }


def workspace(db, settings, financing, actor):
    last = db.get(SyncState, "jinius")
    query = select(Invoice)
    if actor.role == "contractor":
        query = query.where(Invoice.contractor_key == actor.organization_id)
    latest = db.scalar(query.order_by(Invoice.created_at.desc()).limit(1))
    raw = latest.raw if latest else {}
    # The same fields invoice normalisation reads: a synthetic document and a Jinius one name the buyer differently.
    buyer = raw.get("buyer") or raw.get("recipientLegalEntityDetails")
    buyer = buyer if isinstance(buyer, dict) else {}
    buyer_name = first(buyer, "registeredBusinessName", "name", "companyName", default=None)
    return {
        "municipality": {
            "name": settings.municipality_name or buyer_name or "Municipality",
            "name_el": settings.municipality_name_el,
        },
        "contractor": {
            "name": (
                settings.contractor_name
                if actor.role != "contractor" or actor.organization_id == settings.contractor_tin
                else ""
            )
            or (latest.contractor if latest else None)
            or "Contractor",
            "name_el": settings.contractor_name_el
            if actor.role != "contractor" or actor.organization_id == settings.contractor_tin
            else None,
        },
        "city_status": city_status(db, settings),
        "city_services": city_services(db),
        "synced_at": iso(last.last_success) if last else None,
        "language": language(),
        "financing_execution": "synthetic_demo" if financing.demo else "unavailable",
    }


def officer_summary(db, month):
    month = month_value(month)
    invoices = list(
        db.scalars(
            select(Invoice).where(
                month_condition(month), Invoice.currency == "EUR", Invoice.source_status != "Voided"
            )
        )
    )
    totals = dict.fromkeys(
        [
            "invoiced",
            "confirmed",
            "not_confirmed",
            "no_data",
            "rejected",
            "undecided",
            "unverified",
        ],
        0,
    )
    for invoice in invoices:
        totals["invoiced"] += invoice.amount_cents
        run = db.get(VerificationRun, invoice.latest_run_id) if invoice.latest_run_id else None
        verified = (
            invoice.verified_cents
            if run
            and run.invoice_version == invoice.version
            and run.status == "completed"
            and not invoice.source_conflict
            else None
        )
        if verified is None:
            totals["unverified"] += invoice.amount_cents
        else:
            totals["confirmed"] += verified
            totals["unverified"] += max(0, invoice.amount_cents - verified)
            verdicts = {line["line_id"]: line["verdict"] for line in run.result["lines"]}
            for line in db.scalars(
                select(InvoiceLine).where(
                    InvoiceLine.invoice_id == invoice.id,
                    InvoiceLine.invoice_version == invoice.version,
                )
            ):
                verdict = verdicts.get(line.id)
                if verdict in ("not_confirmed", "no_data"):
                    totals[verdict] += line.amount_cents
        if invoice.state == "rejected" or invoice.source_status == "Rejected":
            totals["rejected"] += invoice.amount_cents
        elif invoice.state == "received":
            totals["undecided"] += invoice.amount_cents
    return {
        "month": month,
        "currency": "EUR",
        "invoice_count": len(invoices),
        "totals": {k: money(v) for k, v in totals.items()},
    }


def public_summary(db, settings, month):
    month = month_value(month)
    rows = db.execute(
        select(PublishedPayment, InvoicePublication)
        .join(InvoicePublication, PublishedPayment.publication_id == InvoicePublication.id)
        .order_by(PublishedPayment.recorded_at.desc())
    ).all()
    months, selected = set(), []
    for payment, publication in rows:
        if publication.snapshot["currency"] != "EUR":
            continue
        paid_at = payment.recorded_at
        if paid_at.tzinfo is None:
            paid_at = paid_at.replace(tzinfo=UTC)
        paid_month = paid_at.astimezone(ZONE).strftime("%Y-%m")
        months.add(paid_month)
        if paid_month == month:
            selected.append((payment, publication))
    services = defaultdict(
        lambda: {
            "paid": 0,
            "confirmed": 0,
            "not_confirmed": 0,
            "no_data": 0,
            "unverified": 0,
            "not_approved": 0,
            "publications": set(),
        }
    )
    recent, counted = [], set()
    for payment, publication in selected:
        data = publication.snapshot
        types = data.get("work_types") or ["other"]
        kind = types[0] if len(types) == 1 else "mixed"
        service = services[kind]
        service["paid"] += payment.amount_cents
        if publication.id not in counted:
            counted.add(publication.id)
            service["publications"].add(publication.id)
            billed, approved = cents(data["billed_amount"]), cents(data["approved_amount"])
            verified = (
                cents(data["verified_amount"]) if data.get("verified_amount") is not None else None
            )
            service["confirmed"] += verified or 0
            service["unverified"] += max(0, billed - (verified or 0))
            # Old immutable snapshots may not contain the verdict split. Never
            # turn an unverified gap into a negative verdict by guessing.
            service["not_confirmed"] += (
                cents(data["not_confirmed_amount"])
                if data.get("not_confirmed_amount") is not None
                else 0
            )
            service["no_data"] += (
                cents(data["no_data_amount"]) if data.get("no_data_amount") is not None else 0
            )
            service["not_approved"] += max(0, billed - approved)
        if len(recent) < 20:
            recent.append(
                {
                    "publication_id": publication.id,
                    "invoice_id": publication.invoice_id,
                    "version": publication.invoice_version,
                    "paid_at": iso(payment.recorded_at),
                    "amount": money(payment.amount_cents),
                    "contractor": data["contractor"],
                    "service_type": kind,
                }
            )
    keys = ("paid", "confirmed", "not_confirmed", "no_data", "unverified", "not_approved")
    return {
        "month": month,
        "currency": "EUR",
        **{k: money(sum(v[k] for v in services.values())) for k in keys},
        "services": [
            {
                "service_type": kind,
                **{k: money(value[k]) for k in keys},
                "publication_count": len(value["publications"]),
            }
            for kind, value in sorted(services.items())
        ],
        "recent_payments": recent,
        "months": sorted(months, reverse=True),
        "city_status": city_status(db, settings),
        "city_services": city_services(db),
    }
