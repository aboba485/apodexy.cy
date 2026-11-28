"""Offline unit tests for the Smart Nicosia client. Fixtures are real API responses (28 Nov 2026).

Run from the repo root:  python -m unittest discover -s tests -t .
"""

import io
import json
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

from backend.integrations.smart_nicosia import client as sn

FIX = Path(__file__).parent / "fixtures" / "smart_nicosia"
NOW_MS = 1795858843265  # 2026-11-28 ~09:40 UTC, when fixtures were captured
DAY_MS = 86_400_000


def load(name):
    return json.loads((FIX / name).read_text(encoding="utf-8"))


class FakeApi:
    """Routes _get_json calls to fixtures and emulates the server's 1000-record cap."""

    def __init__(self):
        self.calls = []
        self.range_pool = {
            ("Kyriakou Matsi cam08", "connectionState"): load(
                "range_cam08_connectionState_30d.json"
            ),
            ("YW1394", ",".join(sn.PICKUP_KEYS)): load("range_YW1394_pickups_90d.json"),
        }

    def __call__(self, path, params):
        self.calls.append((path, dict(params)))
        name = params.get("entityName")
        if path == "/getTenantDevices":
            return load("tenant_devices.json")
        if path == "/getLatestTelemetry":
            f = FIX / f"latest_{name}.json"
            return load(f.name) if f.exists() else []
        if path == "/getLatestAttribute":
            return load(f"attributes_{name}.json")
        if path == "/getAlarms":
            return {
                "YL1125": load("alarms_YL1125.json"),
                "Kyriakou Matsi cam08": load("alarms_cam08.json"),
            }.get(name, [])
        if path == "/getTelemetryRange":
            pool = self.range_pool.get((name, params.get("keys")), [])
            lo, hi = int(params["startTs"]), int(params["endTs"])
            hits = [r for r in pool if lo <= int(r["timestamp"]) <= hi]
            hits.sort(key=lambda r: int(r["timestamp"]), reverse=True)  # API: newest first
            return hits[: sn.RANGE_LIMIT]
        raise AssertionError(f"unexpected path {path}")


class ClientTestCase(unittest.TestCase):
    def setUp(self):
        self.api = FakeApi()
        patcher = mock.patch.object(sn, "_get_json", self.api)
        patcher.start()
        self.addCleanup(patcher.stop)


class TestDevices(ClientTestCase):
    def test_counts_by_type(self):
        devices = sn.list_devices()
        self.assertEqual(len(devices), 740)
        self.assertEqual(len(sn.list_devices("Lighting")), 240)
        self.assertEqual(len(sn.list_devices("Wastebin")), 139)
        self.assertEqual(len(sn.list_devices("Camera")), 31)
        self.assertEqual(len(sn.list_devices("InfoPoints")), 15)
        self.assertEqual(set(devices[0]), {"name", "type", "lat", "lon"})

    def test_dirty_coordinate_is_parsed_leniently(self):
        maxmara = next(d for d in sn.list_devices() if d["name"] == "MaxMara")
        self.assertAlmostEqual(maxmara["lat"], 35.165865760686586)
        self.assertIsInstance(maxmara["lon"], float)

    def test_unparseable_coordinates_become_none(self):
        for raw in ("", "abc", None, "nan", "35.1,33.3"):
            self.assertIsNone(sn._parse_float(raw), raw)
        self.assertEqual(sn._parse_float(" 33.36 ,"), 33.36)

    def test_all_coordinates_numeric(self):
        for d in sn.list_devices():
            self.assertIsInstance(d["lat"], float, d["name"])
            self.assertIsInstance(d["lon"], float, d["name"])


class TestLatestAndFreshness(ClientTestCase):
    def test_get_latest_shape(self):
        latest = sn.get_latest("YL1015")
        self.assertEqual(latest["last_lamp_status"], {"value": "True", "ts": 1795837769630})
        self.assertEqual(latest["state"]["value"], "Dimmed")
        self.assertTrue(all(isinstance(v["ts"], int) for v in latest.values()))

    def test_keys_param_is_joined(self):
        sn.get_latest("YL1015", keys=["state", " level "])
        self.assertEqual(self.api.calls[-1][1]["keys"], "state,level")

    def test_get_attributes(self):
        attrs = sn.get_attributes("YL1015")
        self.assertEqual(attrs["inactivityTimeout"]["value"], "15300000")

    def test_last_seen_is_max_timestamp(self):
        self.assertEqual(sn.last_seen("YL1015"), 1795853088175)
        self.assertEqual(sn.last_seen("YL1508"), 1771584708175)  # 2026-02-20
        self.assertIsNone(sn.last_seen("NO_SUCH_DEVICE"))

    def test_is_fresh(self):
        self.assertTrue(sn.is_fresh("YL1015", now_ms=NOW_MS))
        self.assertFalse(sn.is_fresh("YL1508", now_ms=NOW_MS))
        self.assertFalse(sn.is_fresh("NO_SUCH_DEVICE", now_ms=NOW_MS))
        self.assertFalse(sn.is_fresh("YL1015", max_age_hours=1, now_ms=NOW_MS))

    def test_stale_value_still_carries_timestamp(self):
        lamp = sn.get_latest("YL1508")["last_lamp_status"]
        self.assertEqual(lamp["value"], "False")
        self.assertLess(lamp["ts"], NOW_MS - 200 * DAY_MS)


class TestAlarms(ClientTestCase):
    def test_type_is_stripped(self):
        alarms = sn.get_alarms("YL1125")
        self.assertIn("lamp", {a["type"] for a in alarms})
        self.assertFalse(any(a["type"] != a["type"].strip() for a in alarms))

    def test_shape_order_and_uncleared(self):
        alarms = sn.get_alarms("Kyriakou Matsi cam08")
        self.assertEqual(set(alarms[0]), {"type", "status", "severity", "start_ts", "clear_ts"})
        starts = [a["start_ts"] for a in alarms]
        self.assertEqual(starts, sorted(starts))
        active = [a for a in alarms if a["status"] == "ACTIVE_UNACK"]
        self.assertTrue(active)
        self.assertTrue(all(a["clear_ts"] is None for a in active))

    def test_invalid_state_rejected(self):
        with self.assertRaises(ValueError):
            sn.get_alarms("YL1125", state="OPEN")


class TestHistory(ClientTestCase):
    def test_window_splitting_beyond_1000(self):
        pool = self.api.range_pool[("Kyriakou Matsi cam08", "connectionState")]
        self.assertGreater(len(pool), 1000)
        hist = sn.get_history(
            "Kyriakou Matsi cam08", NOW_MS - 30 * DAY_MS, NOW_MS, "connectionState"
        )
        self.assertEqual(len(hist), len(pool))
        range_calls = [c for c in self.api.calls if c[0] == "/getTelemetryRange"]
        self.assertGreater(len(range_calls), 1)

    def test_sorted_and_deduped(self):
        hist = sn.get_history(
            "Kyriakou Matsi cam08", NOW_MS - 30 * DAY_MS, NOW_MS, ["connectionState"]
        )
        ts = [r["ts"] for r in hist]
        self.assertEqual(ts, sorted(ts))
        self.assertEqual(len({(r["key"], r["ts"]) for r in hist}), len(hist))
        self.assertEqual(set(hist[0]), {"key", "ts", "value"})

    def test_under_cap_is_single_request(self):
        sn.get_history("YW1394", NOW_MS - 90 * DAY_MS, NOW_MS, sn.PICKUP_KEYS)
        self.assertEqual(len([c for c in self.api.calls if c[0] == "/getTelemetryRange"]), 1)

    def test_keys_required(self):
        with self.assertRaises(ValueError):
            sn.get_history("YW1394", 0, NOW_MS, None)
        with self.assertRaises(ValueError):
            sn.get_history("YW1394", 0, NOW_MS, "")

    def test_split_stops_on_tiny_window(self):
        dense = [{"key": "k", "timestamp": "5", "value": str(i)} for i in range(1000)]
        with mock.patch.object(sn, "_get_json", return_value=dense) as m:
            sn.get_history("X", 5, 6, "k")
        self.assertEqual(m.call_count, 1)


class TestPickups(ClientTestCase):
    def test_grouping(self):
        pickups = sn.get_pickups("YW1394", NOW_MS - 90 * DAY_MS, NOW_MS)
        self.assertEqual(len(pickups), 4)
        by_level = [(p["level_before"], p["level_after"]) for p in pickups]
        self.assertEqual(by_level, [(75, 9), (73, 7), (81, 8), (73, 8)])
        self.assertEqual(pickups[-1]["ts"], 1794990573000)  # 2026-11-18 08:29 UTC
        ts = [p["ts"] for p in pickups]
        self.assertEqual(ts, sorted(ts))

    def test_missing_level_is_none(self):
        recs = [
            {"key": "pickup_time", "timestamp": "100", "value": "100"},
            {"key": "level_before_pickup", "timestamp": "100", "value": "60"},
        ]
        with mock.patch.object(sn, "_get_json", return_value=recs):
            self.assertEqual(
                sn.get_pickups("X", 0, 200), [{"ts": 100, "level_before": 60, "level_after": None}]
            )


class TestHttp(unittest.TestCase):
    """Exercises _get_json itself with a patched urlopen."""

    def _resp(self, body, status=200):
        r = mock.MagicMock()
        r.status = status
        r.read.return_value = json.dumps(body).encode()
        r.__enter__.return_value = r
        return r

    def setUp(self):
        p = mock.patch.object(sn.time, "sleep")
        p.start()
        self.addCleanup(p.stop)

    def test_url_encodes_names_with_spaces(self):
        with mock.patch.object(sn.urllib.request, "urlopen", return_value=self._resp([])) as m:
            sn.get_latest("Kyriakou Matsi cam08")
        url = m.call_args[0][0].full_url
        self.assertIn("entityName=Kyriakou%20Matsi%20cam08", url)
        self.assertNotIn("keys=", url)
        self.assertEqual(m.call_args[1]["timeout"], 30)

    def test_network_error_retried_twice_then_wrapped(self):
        err = urllib.error.URLError("boom")
        with mock.patch.object(sn.urllib.request, "urlopen", side_effect=err) as m:
            with self.assertRaises(sn.SmartNicosiaError) as ctx:
                sn.get_latest("YL1015")
        self.assertEqual(m.call_count, 3)
        self.assertEqual(ctx.exception.path, "/getLatestTelemetry")
        self.assertIsNone(ctx.exception.status)

    def test_retry_then_success(self):
        err = urllib.error.HTTPError("u", 503, "Service Unavailable", {}, io.BytesIO())
        ok = self._resp([{"key": "level", "timestamp": "10", "value": "5"}])
        with mock.patch.object(sn.urllib.request, "urlopen", side_effect=[err, ok]):
            self.assertEqual(sn.get_latest("YL1015"), {"level": {"value": "5", "ts": 10}})

    def test_client_error_not_retried(self):
        err = urllib.error.HTTPError("u", 400, "Bad Request", {}, io.BytesIO())
        with mock.patch.object(sn.urllib.request, "urlopen", side_effect=err) as m:
            with self.assertRaises(sn.SmartNicosiaError) as ctx:
                sn.get_alarms("YL1015")
        self.assertEqual(m.call_count, 1)
        self.assertEqual((ctx.exception.path, ctx.exception.status), ("/getAlarms", 400))

    def test_invalid_json_wrapped(self):
        r = self._resp([])
        r.read.return_value = b"<html>"
        with mock.patch.object(sn.urllib.request, "urlopen", return_value=r):
            with self.assertRaises(sn.SmartNicosiaError):
                sn.list_devices()


if __name__ == "__main__":
    unittest.main()
