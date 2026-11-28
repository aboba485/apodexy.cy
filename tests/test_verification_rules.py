"""Business-rule boundaries with frozen times, independent of model/network output."""

from copy import deepcopy
from datetime import UTC, date, datetime
from types import SimpleNamespace

import pytest

from backend.verification import evaluate

CAPTURED = datetime(2026, 11, 28, 12, tzinfo=UTC)
TS = int(CAPTURED.timestamp() * 1000)
DAY = 86_400_000


def case(device_type="Lighting", *, value="True", quantity="1"):
    invoice = SimpleNamespace(
        version=1,
        currency="EUR",
        amount_cents=8500,
        period_start=date(2026, 11, 26),
        period_end=date(2026, 11, 27),
        pricing_supported=True,
    )
    line = SimpleNamespace(id="line-1", device_id="asset-1", quantity=quantity, amount_cents=8500)
    data = {
        "captured_at": CAPTURED.isoformat(),
        "device": {"name": "asset-1", "type": device_type},
        "latest": {
            "last_lamp_status": {"ts": TS - 3_600_000, "value": value},
            "level": {"ts": TS - 3_600_000, "value": "8"},
        },
        "history": [{"key": "last_lamp_status", "ts": TS - 3_600_000, "value": value}],
        "history_complete": True,
        "window": {"start_ms": TS - 3 * DAY, "end_ms": TS, "truncated": False},
    }
    evidence = SimpleNamespace(
        id="evidence-1", line_id=line.id, device_id=line.device_id, status="collected", data=data
    )
    return invoice, line, evidence


def decision(invoice, line, evidence):
    result, report = evaluate(invoice, [line], [evidence])
    return result.lines[0].verdict, report["lines"][0]["rule_code"]


@pytest.mark.parametrize(
    ("value", "expected"),
    [("True", "confirmed"), ("False", "not_confirmed"), ("UNKNOWN", "no_data")],
)
def test_post_repair_lamp_values(value, expected):
    assert decision(*case(value=value))[0] == expected


def test_stale_lamp_cannot_be_revived_by_a_fresh_heartbeat():
    invoice, line, item = case(value="False")
    item.data["latest"]["last_lamp_status"]["ts"] = TS - 200 * DAY
    item.data["latest"]["active"] = {"ts": TS, "value": "True"}
    assert decision(invoice, line, item) == ("no_data", "stale_lamp")


def test_reading_during_repair_is_not_post_repair_proof():
    invoice, line, item = case()
    item.data["latest"]["last_lamp_status"]["ts"] = TS - 20 * 3_600_000
    item.data["history"] = []
    assert decision(invoice, line, item)[1] == "post_repair_reading_missing"


def test_future_or_conflicting_readings_do_not_confirm():
    invoice, line, item = case()
    item.data["latest"]["last_lamp_status"]["ts"] = TS + 1
    assert decision(invoice, line, item)[0] == "no_data"
    invoice, line, item = case()
    item.data["history"].append({**item.data["history"][0], "value": "False"})
    assert decision(invoice, line, item) == ("no_data", "invalid_lamp_value")


@pytest.mark.parametrize("quantity", ["2", "10", "0.5"])
def test_one_lamp_does_not_confirm_multiple_repairs(quantity):
    assert decision(*case(quantity=quantity))[1] == "ambiguous_quantity"


def test_incomplete_history_is_unknown_even_when_lamp_is_off():
    invoice, line, item = case(value="False")
    item.data["history_complete"] = False
    assert decision(invoice, line, item) == ("no_data", "incomplete_history")


def test_duplicate_devices_and_unsupported_sla_are_not_counted():
    invoice, line, item = case()
    other, second = deepcopy(line), deepcopy(item)
    other.id, second.id, second.line_id = "line-2", "evidence-2", "line-2"
    result, report = evaluate(invoice, [line, other], [item, second])
    assert {line.verdict for line in result.lines} == {"no_data"}
    assert report["verified_amount"] == "0.00"
    assert decision(*case("Camera"))[1] == "unsupported_rule"


def pickup(item, ts, before="73", after="8"):
    item.data["history"].extend(
        [
            {"key": "pickup_time", "ts": ts, "value": str(ts)},
            {"key": "level_before_pickup", "ts": ts, "value": before},
            {"key": "level_after_pickup", "ts": ts, "value": after},
        ]
    )


def test_bin_uses_fresh_level_and_events_inside_invoice_period():
    invoice, line, item = case("Wastebin", quantity="2")
    item.data["latest"]["pickup_time"] = {"ts": TS - 100 * DAY, "value": str(TS - 100 * DAY)}
    pickup(item, TS - DAY)
    pickup(item, TS - 2 * DAY, "81", "7")
    assert decision(invoice, line, item)[0] == "confirmed"
    # Duplication of the same API row is not another pickup.
    item.data["history"] *= 2
    line.quantity = "3"
    assert decision(invoice, line, item)[0] == "not_confirmed"


@pytest.mark.parametrize(
    ("before", "after", "expected"),
    [
        ("8", "73", "not_confirmed"),
        ("8", "8", "not_confirmed"),
        ("101", "8", "no_data"),
        ("bad", "8", "no_data"),
    ],
)
def test_bin_level_boundaries(before, after, expected):
    invoice, line, item = case("Wastebin")
    pickup(item, TS - DAY, before, after)
    assert decision(invoice, line, item)[0] == expected


def test_missing_pickup_values_and_stale_bin_are_unknown():
    invoice, line, item = case("Wastebin")
    item.data["history"] = [{"key": "pickup_time", "ts": TS - DAY, "value": str(TS - DAY)}]
    assert decision(invoice, line, item)[1] == "incomplete_pickup"
    item.data["latest"]["level"]["ts"] = TS - 2 * DAY
    assert decision(invoice, line, item)[1] == "stale_bin"


def test_pickup_after_period_does_not_prove_collection_in_period():
    invoice, line, item = case("Wastebin")
    pickup(item, TS - 3_600_000)
    assert decision(invoice, line, item)[0] == "not_confirmed"
    invoice.period_end = date(2026, 11, 28)
    assert decision(invoice, line, item)[1] == "unfinished_period"


def test_unsupported_pricing_and_unknown_device_fail_closed():
    invoice, line, item = case()
    invoice.pricing_supported = False
    assert decision(invoice, line, item)[1] == "unsupported_pricing"
    invoice.pricing_supported = True
    item.device_id = "different-device"
    assert decision(invoice, line, item)[1] == "mapping_required"


def test_same_snapshot_replays_identically_without_wall_clock():
    invoice, line, item = case()
    first = evaluate(invoice, [line], [item])
    second = evaluate(deepcopy(invoice), [deepcopy(line)], [deepcopy(item)])
    assert first == second
    assert first[1]["amount_match_percent"] == "100.00"


@pytest.mark.parametrize(("value", "expected"), [("True", "confirmed"), ("False", "not_confirmed")])
def test_late_invoice_accepts_fresh_post_repair_observation(value, expected):
    invoice, line, item = case(value=value)
    invoice.period_start, invoice.period_end = date(2026, 11, 23), date(2026, 11, 24)
    item.data["window"]["start_ms"] = TS - 7 * DAY
    before = deepcopy(item.data)
    assert decision(invoice, line, item)[0] == expected
    assert item.data == before


def test_late_invoice_still_requires_current_lamp_data():
    invoice, line, item = case()
    invoice.period_start, invoice.period_end = date(2026, 11, 23), date(2026, 11, 24)
    item.data["window"]["start_ms"] = TS - 7 * DAY
    item.data["latest"]["last_lamp_status"]["ts"] = TS - 2 * DAY
    assert decision(invoice, line, item) == ("no_data", "stale_lamp")


def test_fresh_reading_before_end_of_work_is_not_confirmation():
    invoice, line, item = case()
    invoice.period_end = date(2026, 11, 28)
    assert decision(invoice, line, item) == ("no_data", "post_repair_reading_missing")
