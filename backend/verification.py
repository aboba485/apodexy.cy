"""Pure, replayable rules. Model output never enters the verdict or money calculation.

Invoice dates are inclusive in Asia/Nicosia. For lighting, the repair cutoff is
midnight after period_end, with one calendar day of post-repair observations.
Freshness is measured at snapshot capture, so replaying a snapshot is stable.
"""

from collections import Counter, defaultdict
from datetime import UTC, datetime, time, timedelta
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from zoneinfo import ZoneInfo

from .normalization import money
from .schemas import LineVerdict, VerificationResult

RULES_VERSION = "nicosia-mvp-1"


def timestamp(value):
    if isinstance(value, bool):
        return None
    try:
        number = Decimal(str(value))
        return int(number) if number.is_finite() and number == int(number) and number > 0 else None
    except (ValueError, InvalidOperation, TypeError, OverflowError):
        return None


def decimal(value):
    try:
        number = Decimal(str(value))
        return number if number.is_finite() else None
    except (InvalidOperation, TypeError):
        return None


def percent(numerator, denominator):
    if not denominator:
        return None
    return str(
        (Decimal(numerator) * 100 / denominator).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    )


def _fresh(ts, captured_ms, hours):
    return ts is not None and 0 <= captured_ms - ts <= hours * 3_600_000


def _bounds(invoice):
    zone = ZoneInfo("Asia/Nicosia")
    lo = datetime.combine(invoice.period_start, time.min, zone)
    cutoff = datetime.combine(invoice.period_end + timedelta(days=1), time.min, zone)
    hi = datetime.combine(invoice.period_end + timedelta(days=2), time.min, zone)
    return [int(point.timestamp() * 1000) for point in (lo, cutoff, hi)]


def _captured_ms(data):
    try:
        captured = datetime.fromisoformat(data["captured_at"])
        if captured.tzinfo is None:
            return None
        return int(captured.astimezone(UTC).timestamp() * 1000)
    except (ValueError, TypeError, KeyError):
        return None


def _lamp(invoice, line, data, captured_ms, hours):
    _, cutoff, hi = _bounds(invoice)
    latest = data.get("latest", {}).get("last_lamp_status", {})
    if not _fresh(timestamp(latest.get("ts")), captured_ms, hours):
        return (
            "no_data",
            "stale_lamp",
            "Нет свежего показания last_lamp_status; состояние другого показателя его не заменяет.",
        )
    samples = defaultdict(set)
    points = [*data.get("history", []), {"key": "last_lamp_status", **latest}]
    for point in points:
        ts = timestamp(point.get("ts"))
        if (
            point.get("key") == "last_lamp_status"
            and ts is not None
            and cutoff <= ts < hi
            and ts <= captured_ms
            and ts <= data.get("window", {}).get("end_ms", 0)
        ):
            samples[ts].add(str(point.get("value")).strip().lower())
    if not samples:
        return (
            "no_data",
            "post_repair_reading_missing",
            "Нет показания состояния лампы в течение календарного дня после окончания работ.",
        )
    ts = max(samples)
    if not _fresh(ts, captured_ms, hours):
        return (
            "no_data",
            "stale_post_repair_reading",
            f"Показание после ремонта старше допустимых {hours} часов на момент сбора.",
        )
    values = samples[ts]
    moment = datetime.fromtimestamp(ts / 1000, UTC).isoformat()
    if values == {"true"}:
        return (
            "confirmed",
            "lamp_on_after_repair",
            f"После окончания работ last_lamp_status=True ({moment}); показание свежее.",
        )
    if values == {"false"}:
        return (
            "not_confirmed",
            "lamp_off_after_repair",
            f"После окончания работ last_lamp_status=False ({moment}); показание свежее, ремонт не подтверждён.",
        )
    return (
        "no_data",
        "invalid_lamp_value",
        "Показание лампы имеет неизвестное или противоречивое значение.",
    )


def _bin(invoice, line, data, captured_ms, hours):
    # pickup_time is an event: an old last pickup is NOT an offline heartbeat.
    latest = data.get("latest", {}).get("level", {})
    if not _fresh(timestamp(latest.get("ts")), captured_ms, hours):
        return (
            "no_data",
            "stale_bin",
            "Нет свежего показания уровня бака; отсутствие вывоза не означает отсутствие связи.",
        )
    level = decimal(latest.get("value"))
    if level is None or not 0 <= level <= 100:
        return "no_data", "invalid_bin_level", "Последний уровень бака имеет некорректное значение."
    lo, cutoff, _ = _bounds(invoice)
    if captured_ms < cutoff or data.get("window", {}).get("end_ms", 0) < cutoff:
        return (
            "no_data",
            "unfinished_period",
            "Период работ ещё не завершён или история не покрывает его конец.",
        )
    groups = defaultdict(lambda: defaultdict(set))
    for point in data.get("history", []):
        ts = timestamp(point.get("ts"))
        if ts is not None and lo <= ts < cutoff and ts <= captured_ms:
            groups[ts][point.get("key")].add(str(point.get("value")))
    valid, incomplete = 0, False
    for ts, group in groups.items():
        if "pickup_time" not in group:
            if "level_before_pickup" in group or "level_after_pickup" in group:
                incomplete = True
            continue
        if any(
            len(group.get(key, set())) != 1
            for key in ("pickup_time", "level_before_pickup", "level_after_pickup")
        ):
            incomplete = True
            continue
        picked = timestamp(next(iter(group["pickup_time"])))
        before = decimal(next(iter(group["level_before_pickup"])))
        after = decimal(next(iter(group["level_after_pickup"])))
        if (
            picked != ts
            or before is None
            or after is None
            or not (0 <= before <= 100 and 0 <= after <= 100)
        ):
            incomplete = True
            continue
        if after < before:
            valid += 1
    quantity = Decimal(line.quantity)
    if quantity != int(quantity) or quantity < 1:
        return (
            "no_data",
            "ambiguous_bin_quantity",
            "Количество вывозов должно быть целым; дробное количество требует уточнения.",
        )
    if valid >= quantity:
        return (
            "confirmed",
            "pickups_with_level_drop",
            f"В периоде счёта найдено вывозов со снижением уровня: {valid}; заявлено {quantity}.",
        )
    if incomplete:
        return (
            "no_data",
            "incomplete_pickup",
            "Не хватает согласованных данных pickup_time и уровней до/после для заявленного количества вывозов.",
        )
    return (
        "not_confirmed",
        "pickups_missing",
        f"При свежем уровне бака и полной истории подтверждено вывозов {valid} из {quantity}; вся строка не подтверждена.",
    )


def decide(invoice, line, items, duplicate_devices, hours=24):
    def answer(verdict, code, reason):
        return {
            "line_id": line.id,
            "verdict": verdict,
            "rule_code": code,
            "reason": reason,
            "evidence_ids": [item.id for item in items],
        }

    if not invoice.pricing_supported:
        return answer(
            "no_data",
            "unsupported_pricing",
            "Налоги/скидки не распределены по строкам; сумма требует уточнения до подтверждения.",
        )
    if len(items) != 1:
        return answer(
            "no_data", "missing_snapshot", "Требуется один полный снимок доказательств для строки."
        )
    item = items[0]
    if item.status != "collected":
        return answer("no_data", item.status, "Доказательства недоступны: " + item.status + ".")
    data, device = item.data, item.data.get("device", {})
    if (
        not line.device_id
        or item.device_id != line.device_id
        or device.get("name") != line.device_id
    ):
        return answer(
            "no_data",
            "mapping_required",
            "Устройство строки не соответствует снимку; требуется сопоставление.",
        )
    if not invoice.period_start or not invoice.period_end:
        return answer("no_data", "period_required", "В счёте не задан период работ.")
    if duplicate_devices[line.device_id] > 1:
        return answer(
            "no_data",
            "duplicate_device",
            "Устройство указано в нескольких строках; одно событие нельзя учесть повторно.",
        )
    if device.get("type") not in {"Lighting", "Wastebin"}:
        return answer(
            "no_data",
            "unsupported_rule",
            "Для этого типа устройства правило и SLA ещё не согласованы.",
        )
    if device["type"] == "Lighting" and Decimal(line.quantity) != 1:
        return answer(
            "no_data",
            "ambiguous_quantity",
            "Для ремонта требуется одна строка с quantity=1 на один светильник.",
        )
    if not data.get("history_complete") or data.get("window", {}).get("truncated"):
        return answer(
            "no_data",
            "incomplete_history",
            "История периода неполна; отсутствие события не доказывает невыполнение работ.",
        )
    captured = _captured_ms(data)
    lo, _, _ = _bounds(invoice)
    window = data.get("window", {})
    if captured is None or not isinstance(window.get("start_ms"), int) or window["start_ms"] > lo:
        return answer(
            "no_data",
            "invalid_snapshot",
            "Снимок не содержит корректного времени и начала периода.",
        )
    rule = _lamp if device["type"] == "Lighting" else _bin
    return answer(*rule(invoice, line, data, captured, hours))


def evaluate(invoice, lines, evidence, hours=24):
    grouped = defaultdict(list)
    for item in evidence:
        grouped[item.line_id].append(item)
    duplicates = Counter(line.device_id for line in lines if line.device_id)
    decisions = [decide(invoice, line, grouped[line.id], duplicates, hours) for line in lines]
    counts = Counter(item["verdict"] for item in decisions)
    confirmed = {item["line_id"] for item in decisions if item["verdict"] == "confirmed"}
    verified = sum(line.amount_cents for line in lines if line.id in confirmed)
    report = {
        "rules_version": RULES_VERSION,
        "currency": invoice.currency,
        "billed_amount": money(invoice.amount_cents),
        "verified_amount": money(verified),
        "unverified_amount": money(max(0, invoice.amount_cents - verified)),
        "amount_match_percent": percent(verified, invoice.amount_cents),
        "line_match_percent": percent(len(confirmed), len(lines)),
        "data_coverage_percent": percent(len(lines) - counts["no_data"], len(lines)),
        "counts": {key: counts[key] for key in ("confirmed", "not_confirmed", "no_data")},
        "lines": decisions,
        "pricing_supported": invoice.pricing_supported,
    }
    summary = (
        f"Подтверждено {money(verified)} из {money(invoice.amount_cents)} {invoice.currency} "
        f"({report['amount_match_percent'] or '0.00'}%). "
        f"Строк подтверждено: {counts['confirmed']}; не подтверждено: {counts['not_confirmed']}; "
        f"недостаточно данных: {counts['no_data']}."
    )
    result = VerificationResult(
        version=invoice.version,
        summary=summary,
        lines=[
            LineVerdict(**{key: value for key, value in item.items() if key != "rule_code"})
            for item in decisions
        ],
    )
    return result, report
