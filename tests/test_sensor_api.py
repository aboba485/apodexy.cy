from datetime import date, timedelta

from fastapi.testclient import TestClient

from backend.config import Settings
from backend.main import create_app
from backend.models import now
from backend.sensor_api import query_window

from .conftest import OFFICER


def test_bin_catalog_and_latest(client):
    bins = client.get("/api/devices?device_type=Wastebin&limit=200", headers=OFFICER)
    assert bins.status_code == 200
    assert bins.json()["items"][0]["name"] == "DEMO-B01"
    latest = client.get("/api/devices/DEMO-B01/latest", headers=OFFICER)
    assert latest.status_code == 200, latest.text
    assert latest.json()["origin"] == "synthetic_demo"
    level = latest.json()["telemetry"]["level"]
    assert level["value"] == "8"
    assert level["fresh"] is True
    assert level["recorded_at"]


def test_pickups_and_raw_history(client):
    pickups = client.get(
        "/api/devices/DEMO-B01/pickups?start_date=2000-01-01&end_date=2000-01-31", headers=OFFICER
    )
    assert pickups.status_code == 200, pickups.text
    assert pickups.json()["total"] == 1
    assert pickups.json()["items"][0]["level_before"] == 73
    assert pickups.json()["items"][0]["level_after"] == 8
    history = client.get(
        "/api/devices/DEMO-B01/history?keys=pickup_time,level_before_pickup,level_after_pickup",
        headers=OFFICER,
    )
    assert history.status_code == 200, history.text
    assert history.json()["total"] == 3
    assert all(item["recorded_at"] for item in history.json()["items"])


def test_unknown_device_and_silent_device_are_distinct(client):
    assert client.get("/api/devices/UNKNOWN/latest", headers=OFFICER).status_code == 404
    silent = client.get("/api/devices/DEMO-L10/latest", headers=OFFICER)
    assert silent.status_code == 200
    assert silent.json()["status"] == "no_data"
    assert silent.json()["telemetry"] == {}


def test_sensor_queries_require_auth_and_valid_windows(client):
    assert client.get("/api/devices/DEMO-B01/latest").status_code == 401
    assert client.get("/api/devices/DEMO-L01/pickups", headers=OFFICER).status_code == 422
    for query in (
        "start_date=2000-02-01&end_date=2000-01-01",
        "start_date=2000-01-01&end_date=2000-12-31",
        "end_date=9999-12-31",
    ):
        assert (
            client.get("/api/devices/DEMO-B01/pickups?" + query, headers=OFFICER).status_code == 422
        )
    assert client.get("/api/devices/DEMO-B01/history?keys=,", headers=OFFICER).status_code == 422


def test_real_sensors_do_not_require_jinius_credentials(tmp_path, monkeypatch):
    from backend.integrations import smart_nicosia

    monkeypatch.setattr(
        smart_nicosia,
        "list_devices",
        lambda *_: [{"name": "YW1394", "type": "Wastebin", "lat": 35.17, "lon": 33.36}],
    )
    monkeypatch.setattr(
        smart_nicosia,
        "get_latest",
        lambda *_: {"level": {"value": "73", "ts": int(now().timestamp() * 1000)}},
    )
    app = create_app(
        Settings(
            mode="demo",
            smart_city_mode="live",
            database_url=f"sqlite:///{tmp_path / 'mixed.db'}",
            _env_file=None,
        )
    )
    with TestClient(app) as client:
        health = client.get("/health").json()
        assert health["mode"] == "demo"
        assert health["smart_city_mode"] == "live"
        assert client.post("/api/sync/jinius", headers=OFFICER).status_code == 200
        latest = client.get("/api/devices/YW1394/latest", headers=OFFICER)
        assert latest.json()["origin"] == "smart_nicosia"
        assert latest.json()["telemetry"]["level"]["value"] == "73"


def test_latest_reports_stale_values_without_relabelling_as_live(client, app, monkeypatch):
    monkeypatch.setattr(
        app.state.sensors,
        "get_latest",
        lambda *_: {
            "level": {"value": "80", "ts": int((now() - timedelta(days=200)).timestamp() * 1000)}
        },
    )
    latest = client.get("/api/devices/DEMO-B01/latest", headers=OFFICER).json()
    assert latest["telemetry"]["level"]["value"] == "80"
    assert latest["telemetry"]["level"]["fresh"] is False


def test_date_window_uses_nicosia_midnights_and_inclusive_end():
    window = query_window(date(2000, 1, 1), date(2000, 1, 2), 93)
    assert window["start_ms"] == 946677600000
    assert window["end_ms"] == window["start_ms"] + 2 * 86_400_000 - 1
