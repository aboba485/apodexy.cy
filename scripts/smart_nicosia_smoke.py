"""Smoke test of the Smart Nicosia client against the LIVE API.

Data is live, so checks are deliberately loose. Baseline captured 28 Nov 2026.
Usage (from the repo root):  python scripts/smart_nicosia_smoke.py
Exit code 0 if every check passes, 1 otherwise.
"""

import sys
import time
from datetime import UTC, datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend.integrations.smart_nicosia import (  # noqa: E402
    SmartNicosiaError,
    get_history,
    get_latest,
    get_pickups,
    is_fresh,
    last_seen,
    list_devices,
)

DAY_MS = 86_400_000
EXPECTED_COUNTS = {"Lighting": 240, "Wastebin": 139, "Camera": 31, "InfoPoints": 15}
results: list[bool] = []


def utc(ms):
    return datetime.fromtimestamp(ms / 1000, UTC) if ms else None


def check(label, ok, detail=""):
    results.append(bool(ok))
    print(f"[{'PASS' if ok else 'FAIL'}] {label}" + (f" - {detail}" if detail else ""))


def step(label, fn):
    t0 = time.monotonic()
    try:
        fn()
    except SmartNicosiaError as e:
        check(label, False, f"API error: {e}")
    print(f"       ({time.monotonic() - t0:.1f}s)")


def devices():
    all_devices = list_devices()
    counts = {t: sum(d["type"] == t for d in all_devices) for t in EXPECTED_COUNTS}
    check("devices: total ~740", abs(len(all_devices) - 740) <= 37, f"total={len(all_devices)}")
    for t, exp in EXPECTED_COUNTS.items():
        check(f"devices: {t} ~{exp}", abs(counts[t] - exp) <= max(2, exp // 20), f"{counts[t]}")
    no_coords = [d["name"] for d in all_devices if d["lat"] is None or d["lon"] is None]
    check("devices: coordinates parsed", len(no_coords) <= 5, f"unparsed={no_coords}")


def lamp_alive():
    lamp = get_latest("YL1015").get("last_lamp_status", {})
    seen = last_seen("YL1015")
    check("YL1015 fresh", is_fresh("YL1015"), f"last_seen={utc(seen)}")
    check(
        "YL1015 last_lamp_status=True",
        lamp.get("value") == "True",
        f"value={lamp.get('value')} at {utc(lamp.get('ts'))}",
    )


def lamp_dead():
    seen = last_seen("YL1508")
    lo = datetime(2026, 2, 19, tzinfo=UTC).timestamp() * 1000
    hi = datetime(2026, 2, 21, tzinfo=UTC).timestamp() * 1000
    check("YL1508 not fresh", not is_fresh("YL1508"))
    check(
        "YL1508 last signal 19-20 Feb 2026",
        seen is not None and lo <= seen < hi,
        f"last_seen={utc(seen)}",
    )


def pickups():
    now = int(time.time() * 1000)
    events = get_pickups("YW1394", now - 90 * DAY_MS, now)
    by_day = {
        utc(p["ts"]).date().isoformat(): (p["level_before"], p["level_after"]) for p in events
    }
    print("       pickups:", ", ".join(f"{d} {b}%->{a}%" for d, (b, a) in sorted(by_day.items())))
    check("YW1394 pickup 2026-11-04 81%->8%", by_day.get("2026-11-04") == (81, 8))
    check("YW1394 pickup 2026-11-18 73%->8%", by_day.get("2026-11-18") == (73, 8))


def camera_split():
    now = int(time.time() * 1000)
    hist = get_history("Kyriakou Matsi cam08", now - 30 * DAY_MS, now, "connectionState")
    ts = [r["ts"] for r in hist]
    check(
        "cam08 30d connectionState > 1000 records (split works)",
        len(hist) > 1000,
        f"records={len(hist)}, {utc(ts[0]) if ts else None} .. {utc(ts[-1]) if ts else None}",
    )
    check(
        "cam08 history sorted, no duplicates",
        ts == sorted(ts) and len({(r["key"], r["ts"]) for r in hist}) == len(hist),
    )


if __name__ == "__main__":
    print(f"Smart Nicosia live smoke test, {datetime.now(UTC):%Y-%m-%d %H:%M} UTC")
    step("devices", devices)
    step("YL1015", lamp_alive)
    step("YL1508", lamp_dead)
    step("YW1394", pickups)
    step("cam08", camera_split)
    print(f"\n{sum(results)}/{len(results)} checks passed")
    sys.exit(0 if all(results) else 1)
