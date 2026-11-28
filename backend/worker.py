"""Poll invoices, recover evidence/analysis jobs. Never approve or pay invoices."""

import argparse
import logging
import signal
import threading

from sqlalchemy import and_, or_, select

from .config import Settings
from .errors import DomainError, UpstreamError
from .main import create_app
from .models import VerificationRun, now

logger = logging.getLogger(__name__)


def main():
    parser = argparse.ArgumentParser(
        description="Poll Jinius and process sensor verification/OpenAI analysis jobs"
    )
    parser.add_argument("--env-file", default=".env")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    app = create_app(Settings(_env_file=args.env_file))
    stopping = threading.Event()
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, lambda *_: stopping.set())
    try:
        while not stopping.is_set():
            try:
                result = app.state.sync.run()
                logger.info(
                    "Jinius sync: imported=%s refreshed=%s", result["imported"], result["refreshed"]
                )
            except (DomainError, UpstreamError):
                logger.warning("Jinius sync incomplete; previous cursor retained")
            with app.state.sessions() as db:
                queued = list(
                    db.scalars(
                        select(VerificationRun.id)
                        .where(
                            or_(
                                VerificationRun.status == "queued",
                                and_(
                                    VerificationRun.status == "collecting",
                                    VerificationRun.lease_until < now(),
                                ),
                            )
                        )
                        .limit(20)
                    )
                )
            for run_id in queued:
                if stopping.is_set():
                    break
                try:
                    app.state.evidence.collect(run_id)
                except Exception:
                    logger.warning("Evidence collection failed for run %s", run_id)
            if app.state.settings.agent_auto_analyze:
                app.state.analysis.enqueue_unverified()
            for analysis_id in app.state.analysis.pending_ids():
                if stopping.is_set():
                    break
                app.state.analysis.process(analysis_id)
            stopping.wait(app.state.settings.poll_seconds)
    finally:
        app.state.jinius.close()
        if app.state.llm:
            app.state.llm.close()
        app.state.engine.dispose()


if __name__ == "__main__":
    main()
