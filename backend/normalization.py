"""Strict boundary between provider documents and our stable internal data model.

The read-side Jinius document fields were checked against an actual integration
invoice. Additional response variants and financial writes still need Swagger.
Unknown documents fail explicitly and are not silently skipped by synchronization.
"""

import hashlib
import json
from datetime import date
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

from .errors import DomainError


def fingerprint(value) -> str:
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
    ).hexdigest()


def cents(value) -> int:
    try:
        number = Decimal(str(value))
        if (
            not number.is_finite()
            or number < 0
            or number.as_tuple().exponent < -2
            or number * 100 > 9_223_372_036_854_775_807
        ):
            raise ValueError
        return int(number * 100)
    except (ValueError, InvalidOperation, TypeError) as error:
        raise DomainError(
            "invalid_money", "Amount must be nonnegative with at most 2 decimal places", 422
        ) from error


def money(value: int | None):
    return None if value is None else f"{Decimal(value) / 100:.2f}"


def unwrap_invoice(raw):
    if isinstance(raw, dict) and isinstance(raw.get("invoice"), dict):
        return raw["invoice"]
    if isinstance(raw, dict):
        return raw
    raise DomainError("unsupported_invoice", "Expected an invoice object from Jinius", 502)


def first(raw, *keys, default=None):
    for key in keys:
        if raw.get(key) is not None:
            return raw[key]
    return default


def normalize_invoice(raw: dict) -> dict:
    raw = unwrap_invoice(raw)
    external_id = first(raw, "id", "invoiceId")
    number = first(raw, "documentNumber", "invoiceNumber", "number")
    lines = raw.get("lineItems")
    if not external_id or not number or not isinstance(lines, list) or not lines:
        raise DomainError(
            "unsupported_invoice",
            "Jinius invoice needs id, documentNumber and nonempty lineItems; check Swagger",
            502,
        )
    currency = first(raw, "currency", "currencyCode")
    if not isinstance(currency, str) or len(currency) != 3:
        raise DomainError("unsupported_currency", "Invoice currency must be a 3-letter code", 502)
    seller = raw.get("seller") or raw.get("issuerLegalEntityDetails") or {}
    if not isinstance(seller, dict):
        raise DomainError("unsupported_invoice", "Expected seller object; check Swagger", 502)
    buyer = raw.get("buyer") or raw.get("recipientLegalEntityDetails") or {}
    if not isinstance(buyer, dict):
        raise DomainError("unsupported_invoice", "Expected buyer object; check Swagger", 502)
    delivery = raw.get("deliveryDetails") or {}
    if not isinstance(delivery, dict) or not isinstance(delivery.get("period", {}), dict):
        raise DomainError("invalid_period", "Expected deliveryDetails.period object", 502)
    period = delivery.get("period") or {}
    try:
        start = (
            date.fromisoformat(str(period["startDate"])[:10]) if period.get("startDate") else None
        )
        end = date.fromisoformat(str(period["endDate"])[:10]) if period.get("endDate") else None
        if start and end and end < start:
            raise ValueError
    except ValueError as error:
        raise DomainError(
            "invalid_period", "Invoice period must contain ordered ISO dates", 502
        ) from error
    normalized_lines = []
    line_pricing_supported = True
    for position, line in enumerate(lines):
        try:
            quantity = Decimal(str(line["quantity"]))
            price = Decimal(str(line["price"]))
            if not quantity.is_finite() or not price.is_finite() or quantity <= 0 or price < 0:
                raise ValueError
            derived = int((quantity * price * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        except (KeyError, InvalidOperation, ValueError, TypeError) as error:
            raise DomainError(
                "invalid_line", "Invoice line needs finite quantity > 0 and price >= 0", 502
            ) from error
        amount = first(line, "totalAmount", "amount", "lineTotal")
        line_cents = derived if amount is None else cents(amount)
        line_pricing_supported = line_pricing_supported and line_cents == derived
        code = str(line["code"]).strip() if line.get("code") else None
        normalized_lines.append(
            {
                "position": position,
                "code": code,
                "device_id": code,
                "description": str(line.get("description") or ""),
                "quantity": format(quantity.normalize(), "f"),
                "unit_price": format(price.normalize(), "f"),
                "unit": str(line.get("unit") or ""),
                "amount_cents": line_cents,
                "raw": line,
            }
        )
    total = first(raw, "totalAmount", "amount", "total")
    if total is None:
        raise DomainError(
            "missing_invoice_total",
            "Provider invoice total is required; it is never invented from lines",
            502,
        )
    total_cents = cents(total)
    billing = {
        "number": str(number),
        "contractor": str(
            first(
                seller,
                "registeredBusinessName",
                "name",
                "companyName",
                default="Unknown contractor",
            )
        ),
        "contractor_key": str(
            first(
                raw,
                "issuerTaxIdNumber",
                default=first(seller, "tin", "TIN", default="unidentified"),
            )
        ),
        "buyer_key": str(
            first(
                raw,
                "recipientTaxIdNumber",
                default=first(buyer, "tin", "TIN", default="unidentified"),
            )
        ),
        "contract_number": str(raw["contractNumber"])
        if raw.get("contractNumber") is not None
        else None,
        "currency": currency.upper(),
        "amount_cents": total_cents,
        "period_start": start.isoformat() if start else None,
        "period_end": end.isoformat() if end else None,
        "pricing_supported": line_pricing_supported
        and total_cents == sum(line["amount_cents"] for line in normalized_lines),
        "lines": [
            {key: value for key, value in line.items() if key != "raw"} for line in normalized_lines
        ],
    }
    return {
        **billing,
        "external_id": str(external_id),
        "source_status": str(raw.get("status") or "Unknown"),
        "source_fingerprint": fingerprint(billing),
        "lines": normalized_lines,
        "raw": raw,
    }


def payment_records(raw: dict) -> list[dict]:
    records = unwrap_invoice(raw).get("payments", [])
    if not isinstance(records, list):
        raise DomainError("unsupported_payments", "Expected Jinius payments array", 502)
    return records


def normalize_payment(raw: dict):
    if not isinstance(raw, dict) or "lineItems" in raw or "payments" in raw:
        raise DomainError("unsupported_payment", "Expected a payment receipt, not an invoice", 502)
    external_id = first(raw, "id", "paymentId")
    amount = first(raw, "paymentAmount", "amount")
    if not external_id or amount is None:
        raise DomainError(
            "unsupported_payment", "Payment needs a provider ID and amount; check Swagger", 502
        )
    state = str(first(raw, "status", "paymentStatus", default="Pending")).lower()
    status = {
        "completed": "completed",
        "paid": "completed",
        "pending": "pending",
        "processing": "pending",
        "rejected": "rejected",
        "failed": "rejected",
    }.get(state, "unknown")
    return {
        "external_id": str(external_id),
        "amount_cents": cents(amount),
        "status": status,
        # referenceNumber is what the Jinius integration platform returns (seen 29 Nov 2026).
        "reference": first(raw, "reference", "paymentReference", "referenceNumber"),
        "raw": raw,
    }
