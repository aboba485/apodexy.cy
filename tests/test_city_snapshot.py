from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select

from backend.city import lamp_state, last_night, reporting_state
from backend.config import Settings
from backend.main import create_app
from backend.models import CityDeviceSnapshot, CityServiceSnapshot, Invoice

from .conftest import CONTRACTOR, OFFICER

ZONE = ZoneInfo("Asia/Nicosia")
HOUR = 3_600_000


def at(hour, minute=0):
    return datetime(2026, 11, 29, hour, minute, tzinfo=ZONE)


def ms(moment):
    return int(moment.timestamp() * 1000)


def test_last_night_is_the_current_night_once_it_is_two_hours_old():
    start, end = last_night(at(1))
    assert (start, end) == (datetime(2026, 11, 28, 18, tzinfo=ZONE), at(1))
    # By day, and in the first two hours of the evening, the previous whole night counts.
    whole = (datetime(2026, 11, 28, 18, tzinfo=ZONE), at(6))
    assert last_night(at(14)) == whole
    assert last_night(at(19, 30)) == whole
    assert last_night(at(21)) == (at(18), at(21))


def test_bin_camera_and_screen_states_come_from_fresh_readings_only():
    now_ms = ms(at(12))
    fresh, stale = now_ms - HOUR, now_ms - 30 * HOUR
    window = 24 * HOUR
    assert (
        reporting_state("Wastebin", {"level": {"value": "50", "ts": fresh}}, now_ms, window)
        == "active"
    )
    assert (
        reporting_state("Wastebin", {"level": {"value": "50", "ts": stale}}, now_ms, window)
        == "silent"
    )
    assert reporting_state("Wastebin", {}, now_ms, window) == "silent"
    camera = lambda value, ts: {"connectionState": {"value": value, "ts": ts}}  # noqa: E731
    assert reporting_state("Camera", camera("CONNECTED", fresh), now_ms, window) == "active"
    assert reporting_state("Camera", camera("DISCONNECTED", fresh), now_ms, window) == "faulty"
    assert reporting_state("Camera", camera("CONNECTED", stale), now_ms, window) == "silent"
    screen = lambda value, ts: {"state": {"value": value, "ts": ts}}  # noqa: E731
    assert reporting_state("InfoPoints", screen("HEALTHY", fresh), now_ms, window) == "active"
    assert reporting_state("InfoPoints", screen("UNHEALTHY", fresh), now_ms, window) == "faulty"
    assert reporting_state("InfoPoints", screen("HEALTHY", stale), now_ms, window) == "silent"


class Lamps:
    """A lamp whose night readings are given; the test fails if history is read needlessly."""

    def __init__(self, history=None):
        self.history, self.calls = history, 0

    def get_history(self, name, start_ms, end_ms, keys):
        self.calls += 1
        assert self.history is not None, "history must not be read for this lamp"
        return [p for p in self.history if start_ms <= p["ts"] <= end_ms]


def lamp(value, moment):
    return {"last_lamp_status": {"value": value, "ts": ms(moment)}}


def test_a_lamp_is_judged_by_its_last_reading_of_the_night_not_by_a_daytime_reading():
    # At night the latest reading is inside the window and decides, without a history read.
    assert lamp_state(Lamps(), "L", lamp("True", at(0, 30)), at(1)) == "active"
    assert lamp_state(Lamps(), "L", lamp("False", at(0, 30)), at(1)) == "faulty"
    # At noon the latest reading says "off", as every lamp does by day: the night decides.
    night = [
        {
            "key": "last_lamp_status",
            "ts": ms(datetime(2026, 11, 28, 22, tzinfo=ZONE)),
            "value": "False",
        },
        {"key": "last_lamp_status", "ts": ms(at(5)), "value": "True"},
    ]
    sensors = Lamps(night)
    assert lamp_state(sensors, "L", lamp("False", at(11)), at(12)) == "active"
    assert sensors.calls == 1
    assert lamp_state(Lamps([]), "L", lamp("False", at(11)), at(12)) == "silent"
    # A lamp whose newest reading is older than the night is silent, with no history read.
    assert lamp_state(Lamps(), "L", lamp("True", at(1) - timedelta(days=9)), at(1)) == "silent"
    assert lamp_state(Lamps(), "L", {}, at(1)) == "silent"


def test_snapshot_is_saved_by_the_worker_side_and_only_read_by_the_api(client, app):
    assert client.get("/api/workspace", headers=OFFICER).json()["city_services"] == []
    assert client.get("/api/public/summary").json()["city_services"] == []
    counts = app.state.city.refresh()
    # The synthetic catalogue: ten lamps (one silent; one dark unless the day decides) and one bin.
    assert counts["lighting"]["total"] == 10 and counts["lighting"]["silent"] >= 1
    assert sum(counts["lighting"][k] for k in ("active", "faulty", "silent")) == 10
    assert counts["waste_collection"] == {"total": 1, "active": 1, "faulty": 0, "silent": 0}
    assert counts["camera"]["total"] == 0 and counts["info_screen"]["total"] == 0
    for path, headers in (("/api/workspace", OFFICER), ("/api/public/summary", {})):
        services = client.get(path, headers=headers).json()["city_services"]
        assert [s["service_type"] for s in services] == [
            "lighting",
            "waste_collection",
            "camera",
            "info_screen",
        ]
        assert services[0]["total"] == 10 and services[0]["origin"] == "synthetic_demo"
        assert services[0]["scope"] == "provider_catalogue_snapshot"
    # The older measure is untouched: it still describes devices saved as invoice evidence.
    assert client.get("/api/workspace", headers=OFFICER).json()["city_status"]["scope"] == (
        "saved_observed_devices"
    )
    assert app.state.city.due() is False


def test_a_provider_outage_is_not_saved_as_a_silent_city(app):
    app.state.city.refresh()
    with app.state.sessions() as db:
        before = {
            r.service_type: (r.active, r.silent, r.checked_at)
            for r in db.scalars(select(CityServiceSnapshot))
        }
    original = app.state.sensors.get_latest

    def down(name, keys=None):
        raise RuntimeError("provider unreachable")

    app.state.sensors.get_latest = down
    try:
        assert app.state.city.refresh() is None
    finally:
        app.state.sensors.get_latest = original
    with app.state.sessions() as db:
        after = {
            r.service_type: (r.active, r.silent, r.checked_at)
            for r in db.scalars(select(CityServiceSnapshot))
        }
    assert after == before


def test_snapshot_can_be_switched_off_and_real_sensors_get_no_synthetic_invoice(tmp_path):
    off = create_app(
        Settings(
            database_url=f"sqlite:///{tmp_path / 'off.db'}", city_snapshot_minutes=0, _env_file=None
        )
    )
    assert off.state.city.due() is False

    class NoSensors:
        def list_devices(self, device_type=None):
            return []

    live = create_app(
        Settings(
            database_url=f"sqlite:///{tmp_path / 'live.db'}", smart_city_mode="live", _env_file=None
        ),
        sensors=NoSensors(),
    )
    # The demo invoice names synthetic lamps; with real sensors it would be an invoice on nothing.
    assert live.state.jinius.list_payable() == []
    assert (
        create_app(
            Settings(database_url=f"sqlite:///{tmp_path / 'demo.db'}", _env_file=None)
        ).state.jinius.list_payable()[0]["invoiceNumber"]
        == "DEMO-2026-0042"
    )


def test_the_officer_map_reads_the_devices_of_the_saved_snapshot(client, app):
    empty = client.get("/api/city/devices", headers=OFFICER).json()
    assert empty == {
        "scope": "provider_catalogue_snapshot",
        "origin": None,
        "checked_at": None,
        "unlocated": 0,
        "items": [],
    }
    counts = app.state.city.refresh()

    def no_provider(*_, **__):
        raise AssertionError("a GET must not call the sensor provider")

    for name in ("list_devices", "get_latest"):
        setattr(app.state.sensors, name, no_provider)
    # The device list is not public: it needs a session.
    assert client.get("/api/city/devices").status_code == 401
    seen = client.get("/api/city/devices", headers=OFFICER).json()
    assert seen["origin"] == "synthetic_demo" and seen["unlocated"] == 0
    assert (
        seen["checked_at"]
        == client.get("/api/public/summary").json()["city_services"][0]["checked_at"]
    )
    assert len(seen["items"]) == 11
    assert seen["items"][0] == {
        "name": "DEMO-L01",
        "service_type": "lighting",
        "lat": 35.17,
        "lon": 33.3601,
        "state": seen["items"][0]["state"],
    }
    # The map and the counts are one snapshot: per service and state they agree.
    for service, values in counts.items():
        for state in ("active", "faulty", "silent"):
            drawn = [
                d for d in seen["items"] if d["service_type"] == service and d["state"] == state
            ]
            assert len(drawn) == values[state]


def test_a_device_without_a_position_is_counted_not_drawn_and_a_delisted_one_leaves(app, client):
    listed = app.state.sensors.list_devices()
    listed[0] = listed[0] | {"lat": None, "lon": None}
    listed[1] = listed[1] | {"lat": 135.0}  # not a latitude
    app.state.sensors.list_devices = lambda device_type=None: listed
    app.state.city.refresh()
    seen = client.get("/api/city/devices", headers=OFFICER).json()
    assert seen["unlocated"] == 2 and len(seen["items"]) == 9
    assert {"DEMO-L01", "DEMO-L02"}.isdisjoint(d["name"] for d in seen["items"])
    # The counts still include them: they are devices, only without a place on the map.
    assert client.get("/api/public/summary").json()["city_services"][0]["total"] == 10
    del listed[-1]  # the provider no longer lists the bin
    app.state.city.refresh()
    seen = client.get("/api/city/devices", headers=OFFICER).json()
    assert [d for d in seen["items"] if d["service_type"] == "waste_collection"] == []


def test_a_contractor_sees_only_the_devices_of_their_invoices_that_do_not_work(
    client, app, invoice
):
    app.state.city.refresh()
    states = {"DEMO-L09": "faulty", "DEMO-L10": "silent", "DEMO-B01": "faulty"}
    with app.state.sessions() as db:
        for row in db.scalars(select(CityDeviceSnapshot)):
            row.state = states.get(row.name, "active")
        db.commit()
    everything = client.get("/api/city/devices", headers=OFFICER).json()
    assert everything["scope"] == "provider_catalogue_snapshot"
    assert len(everything["items"]) == 11
    own = client.get("/api/city/devices", headers=CONTRACTOR).json()
    assert own["scope"] == "contractor_invoiced_not_working"
    assert own["checked_at"] == everything["checked_at"] and own["unlocated"] == 0
    # The bin is faulty too, but no invoice of this contractor names it; their working
    # lamps are left out.
    assert [(d["name"], d["state"]) for d in own["items"]] == [
        ("DEMO-L09", "faulty"),
        ("DEMO-L10", "silent"),
    ]
    # The invoice belongs to someone else: so do its devices.
    with app.state.sessions() as db:
        db.scalars(select(Invoice)).one().contractor_key = "another-contractor"
        db.commit()
    assert client.get("/api/city/devices", headers=CONTRACTOR).json()["items"] == []
