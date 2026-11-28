"""Read-only client for the open Smart Nicosia sensor API (Nokia IOC, tenant CYTA).

Every public function is self-contained: parameters in, plain data out.
No printing, no global mutable state, no verdict logic.

Conventions:
- All times are int milliseconds UTC.
- Telemetry/attribute values are returned as the raw strings the API sends
  ("True", "100", a JSON string); callers decide how to interpret them.
- Lists are returned in chronological order (oldest first).

API facts this module relies on (verified live, 27-28 Nov 2026):
- GET only, no auth. Unknown device names return 200 with [].
- getTelemetryRange returns at most 1000 records, newest first.
- getAlarms returns at most the last 20 alarms whatever `limit` is.
"""

from __future__ import annotations

import json
import math
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Iterable
from typing import Any

from backend.integrations.tls import verified_context

BASE_URL = "https://nokia.smartnicosia.eu/backend/openapi"
TENANT = "CYTA"
TIMEOUT_S = 30
MAX_RETRIES = 2  # retries after the first attempt
RANGE_LIMIT = 1000  # server-side cap of getTelemetryRange
ALARM_STATES = ("ACTIVE_UNACK", "ACTIVE_ACK", "CLEARED_UNACK", "CLEARED_ACK")
PICKUP_KEYS = ("pickup_time", "level_before_pickup", "level_after_pickup")

_HOUR_MS = 3_600_000


class SmartNicosiaError(Exception):
    """Non-200 response, network failure or unparseable body."""

    def __init__(self, path: str, status: int | None, message: str):
        self.path = path
        self.status = status
        super().__init__(f"{path} -> {status if status is not None else 'no response'}: {message}")


# --------------------------------------------------------------------------- HTTP


def _get_json(path: str, params: dict[str, Any]) -> Any:
    """GET BASE_URL+path with params; return decoded JSON. Retries network errors and 5xx/429."""
    query = urllib.parse.urlencode(
        {k: v for k, v in params.items() if v is not None}, quote_via=urllib.parse.quote
    )
    url = f"{BASE_URL}{path}?{query}"
    req = urllib.request.Request(
        url,
        headers={"Accept": "application/json", "User-Agent": "apodeixi-smart-nicosia-client/1.0"},
    )
    last: SmartNicosiaError | None = None
    context = verified_context()
    for attempt in range(MAX_RETRIES + 1):
        if attempt:
            time.sleep(attempt)  # 1 s, then 2 s
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT_S, context=context) as resp:
                body = resp.read()
                if resp.status != 200:
                    raise SmartNicosiaError(path, resp.status, "unexpected status")
        except urllib.error.HTTPError as e:
            last = SmartNicosiaError(path, e.code, e.reason or "HTTP error")
            if e.code >= 500 or e.code == 429:
                continue
            raise last from e
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as e:
            last = SmartNicosiaError(path, None, f"network error: {e}")
            continue
        try:
            return json.loads(body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as e:
            raise SmartNicosiaError(path, 200, f"invalid JSON: {e}") from e
    assert last is not None
    raise last


def _device_params(name: str, **extra: Any) -> dict[str, Any]:
    return {"entityType": "DEVICE", "entityName": name, **extra}


def _keys_param(keys: str | Iterable[str] | None) -> str | None:
    if keys is None:
        return None
    if isinstance(keys, str):
        keys = keys.split(",")
    cleaned = [k.strip() for k in keys if k and k.strip()]
    return ",".join(cleaned) or None


# --------------------------------------------------------------------------- parsing


def _parse_float(raw: Any) -> float | None:
    """Lenient float: tolerates whitespace and stray separators ('35.1658,'). None on failure."""
    if raw is None:
        return None
    s = str(raw).strip().strip(",;").strip()
    try:
        v = float(s)
    except ValueError:
        return None
    return v if math.isfinite(v) else None


def _parse_int(raw: Any) -> int | None:
    v = _parse_float(raw)
    return int(v) if v is not None else None


def _parse_ts(raw: Any) -> int | None:
    """Millisecond timestamp; '0', empty or garbage -> None."""
    v = _parse_int(raw)
    return v if v else None


def _kv_map(records: list[dict]) -> dict[str, dict[str, Any]]:
    """[{key, timestamp, value}] -> {key: {value, ts}}, keeping the newest entry per key."""
    out: dict[str, dict[str, Any]] = {}
    for r in records or []:
        key = r.get("key")
        if key is None:
            continue
        ts = _parse_ts(r.get("timestamp"))
        prev = out.get(key)
        if prev is None or (ts or 0) > (prev["ts"] or 0):
            out[key] = {"value": r.get("value"), "ts": ts}
    return out


def _normalise_history(records: Iterable[dict]) -> list[dict[str, Any]]:
    """Dedupe by (key, ts) and sort oldest first."""
    seen: dict[tuple[str, int | None], dict[str, Any]] = {}
    for r in records:
        ts = _parse_ts(r.get("timestamp"))
        k = (r.get("key"), ts)
        if k not in seen:
            seen[k] = {"key": r.get("key"), "ts": ts, "value": r.get("value")}
    return sorted(seen.values(), key=lambda x: ((x["ts"] or 0), x["key"] or ""))


# --------------------------------------------------------------------------- public API


def list_devices(device_type: str | None = None) -> list[dict[str, Any]]:
    """All CYTA devices as [{name, type, lat, lon}]; optional exact filter on device_type."""
    raw = _get_json("/getTenantDevices", {"entityType": "TENANT", "entityName": TENANT})
    out = []
    for d in raw or []:
        if device_type is not None and d.get("device_type") != device_type:
            continue
        coords = {kv.get("key"): kv.get("value") for kv in d.get("device_key_type") or []}
        out.append(
            {
                "name": d.get("device_name"),
                "type": d.get("device_type"),
                "lat": _parse_float(coords.get("latitude")),
                "lon": _parse_float(coords.get("longitude")),
            }
        )
    return out


def get_latest(name: str, keys: str | Iterable[str] | None = None) -> dict[str, dict[str, Any]]:
    """Latest telemetry: {key: {value, ts}}. Empty dict for unknown/silent devices."""
    raw = _get_json("/getLatestTelemetry", _device_params(name, keys=_keys_param(keys)))
    return _kv_map(raw)


def get_attributes(name: str) -> dict[str, dict[str, Any]]:
    """Latest server attributes: {key: {value, ts}}."""
    raw = _get_json("/getLatestAttribute", _device_params(name))
    return _kv_map(raw)


def get_history(
    name: str, start_ms: int, end_ms: int, keys: str | Iterable[str]
) -> list[dict[str, Any]]:
    """Telemetry in [start_ms, end_ms] as [{key, ts, value}], oldest first.

    The API caps a response at 1000 records, so a full response triggers a
    recursive split of the window into halves; results are merged and deduped.
    """
    keys_q = _keys_param(keys)
    if not keys_q:
        raise ValueError("keys is required: without it the 1000-record cap covers only ~2 days")
    start_ms, end_ms = int(start_ms), int(end_ms)
    if end_ms < start_ms:
        raise ValueError("end_ms must be >= start_ms")
    return _normalise_history(_fetch_range(name, start_ms, end_ms, keys_q))


def _fetch_range(name: str, start_ms: int, end_ms: int, keys_q: str) -> list[dict]:
    raw = (
        _get_json(
            "/getTelemetryRange", _device_params(name, startTs=start_ms, endTs=end_ms, keys=keys_q)
        )
        or []
    )
    if len(raw) < RANGE_LIMIT or end_ms - start_ms < 2:
        return raw
    mid = (start_ms + end_ms) // 2
    # Halves overlap at `mid` so nothing is lost whether endTs is inclusive or not.
    return _fetch_range(name, start_ms, mid, keys_q) + _fetch_range(name, mid, end_ms, keys_q)


def get_alarms(name: str, state: str | None = None) -> list[dict[str, Any]]:
    """Alarms as [{type, status, severity, start_ts, clear_ts|None}], oldest first.

    The API returns only the last 20. `type` is stripped (raw values look like ' lamp').
    """
    if state is not None and state not in ALARM_STATES:
        raise ValueError(f"state must be one of {ALARM_STATES}")
    raw = _get_json("/getAlarms", _device_params(name, state=state))
    out = [
        {
            "type": (a.get("type") or "").strip(),
            "status": a.get("status"),
            "severity": a.get("severity"),
            "start_ts": _parse_ts(a.get("start_ts")),
            "clear_ts": _parse_ts(a.get("clear_ts")),
        }
        for a in raw or []
    ]
    return sorted(out, key=lambda a: a["start_ts"] or 0)


def last_seen(name: str) -> int | None:
    """Max timestamp across the device's latest telemetry, or None if it has none."""
    stamps = [v["ts"] for v in get_latest(name).values() if v["ts"]]
    return max(stamps) if stamps else None


def is_fresh(name: str, max_age_hours: float = 24, now_ms: int | None = None) -> bool:
    """True if the device reported anything within max_age_hours of now_ms (default: now)."""
    seen = last_seen(name)
    if seen is None:
        return False
    now = int(time.time() * 1000) if now_ms is None else int(now_ms)
    return now - seen <= max_age_hours * _HOUR_MS


def get_pickups(bin_name: str, start_ms: int, end_ms: int) -> list[dict[str, Any]]:
    """Wastebin pickups as [{ts, level_before, level_after}], oldest first.

    pickup_time / level_before_pickup / level_after_pickup are separate records
    sharing one timestamp; they are grouped by it. A missing level is None.
    """
    events: dict[int, dict[str, Any]] = {}
    for r in get_history(bin_name, start_ms, end_ms, PICKUP_KEYS):
        if r["ts"] is None:
            continue
        ev = events.setdefault(r["ts"], {"ts": r["ts"], "level_before": None, "level_after": None})
        if r["key"] == "level_before_pickup":
            ev["level_before"] = _parse_int(r["value"])
        elif r["key"] == "level_after_pickup":
            ev["level_after"] = _parse_int(r["value"])
    return [events[t] for t in sorted(events)]
