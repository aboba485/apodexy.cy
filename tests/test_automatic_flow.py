from copy import deepcopy
from datetime import timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select

from backend.config import Settings
from backend.errors import UpstreamError
from backend.main import create_app
from backend.models import AnalysisJob, DemoDocument, VerificationRun, now
from backend.sync import SyncService
from backend.worker import run_cycle

from .conftest import CONTRACTOR, OFFICER


def jobs(app):
    with app.state.sessions() as db:
        return list(db.scalars(select(AnalysisJob).order_by(AnalysisJob.created_at)))


def test_import_queues_and_worker_verifies_without_manual_analyze(client, app, invoice):
    assert app.state.settings.agent_auto_analyze is True
    queued = jobs(app)
    assert len(queued) == 1 and queued[0].status == "queued"
    run_cycle(app)
    view = client.get(f"/api/invoices/{invoice['id']}", headers=OFFICER).json()
    assert view["analysis"]["id"] == queued[0].id
    assert view["analysis"]["status"] == "completed"
    assert view["verified_amount"] == "680.00"
    assert view["verification"]["evidence"]
    assert view["approved_amount"] is None and view["payments"] == []
    supplier = client.get(f"/api/invoices/{invoice['id']}", headers=CONTRACTOR).json()
    assert supplier["summary"] is None and supplier["verified_amount"] is None
    assert supplier["verification_withheld"] is True
    assert supplier["analysis"] is None and supplier["verification"] is None
    for _ in range(2):
        run_cycle(app)
    assert len(jobs(app)) == 1
    with app.state.sessions() as db:
        assert len(list(db.scalars(select(VerificationRun)))) == 1


def test_changed_undecided_invoice_is_automatically_checked_again(client, app, invoice):
    run_cycle(app)
    first = jobs(app)[0]
    with app.state.sessions() as db:
        document = db.get(DemoDocument, invoice["external_id"])
        raw = deepcopy(document.raw)
        raw["lineItems"][0]["description"] = "Corrected description of DEMO-L01"
        document.raw = raw
        db.commit()
    assert client.post("/api/sync/jinius", headers=OFFICER).status_code == 200
    assert len(jobs(app)) == 2 and jobs(app)[1].invoice_version == 2
    run_cycle(app)
    assert jobs(app)[1].status == "completed"
    assert jobs(app)[0].data == first.data


def test_queue_and_expired_running_lease_survive_restart(tmp_path):
    settings = Settings(database_url=f"sqlite:///{tmp_path / 'restart.db'}", _env_file=None)
    first = create_app(settings)
    with TestClient(first) as client:
        assert client.post("/api/sync/jinius", headers=OFFICER).status_code == 200
        job = jobs(first)[0]
        with first.state.sessions() as db:
            record = db.get(AnalysisJob, job.id)
            record.status, record.lease_token = "running", "interrupted-worker"
            record.lease_until = now() - timedelta(minutes=1)
            db.commit()
    second = create_app(settings)
    with TestClient(second):
        run_cycle(second)
        recovered = jobs(second)
        assert len(recovered) == 1 and recovered[0].id == job.id
        assert recovered[0].status == "completed"


def test_worker_recovers_gap_between_committed_import_and_queue(tmp_path, monkeypatch):
    app = create_app(Settings(database_url=f"sqlite:///{tmp_path / 'gap.db'}", _env_file=None))
    with TestClient(app):
        SyncService(app.state.sessions, app.state.jinius).run()  # crash before import callback
        assert jobs(app) == []

        def unavailable():
            raise UpstreamError("Jinius unavailable")

        monkeypatch.setattr(app.state.sync, "run", unavailable)
        run_cycle(app)
        assert len(jobs(app)) == 1 and jobs(app)[0].status == "completed"


def test_explicit_opt_out_keeps_manual_analyze_working(tmp_path):
    settings = Settings(
        database_url=f"sqlite:///{tmp_path / 'manual.db'}", agent_auto_analyze=False, _env_file=None
    )
    app = create_app(settings)
    with TestClient(app) as client:
        run_cycle(app)
        assert jobs(app) == []
        invoice = client.get("/api/invoices", headers=OFFICER).json()["items"][0]
        response = client.post(
            f"/api/invoices/{invoice['id']}/analyze", headers=OFFICER, json={"version": 1}
        )
        assert response.status_code == 202
        assert jobs(app)[0].status == "completed"
