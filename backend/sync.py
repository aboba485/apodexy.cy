from datetime import timedelta
from uuid import uuid4

from sqlalchemy import or_, select, update
from sqlalchemy.exc import IntegrityError

from .errors import DomainError, UpstreamError
from .models import Invoice, SyncState, now
from .repository import ingest_invoice


class SyncService:
    def __init__(self, sessions, jinius, on_import=None):
        self.sessions, self.jinius, self.on_import = sessions, jinius, on_import

    def run(self):
        started, token = now(), str(uuid4())
        with self.sessions() as db:
            if db.get(SyncState, "jinius") is None:
                db.add(SyncState(name="jinius"))
                try:
                    db.commit()
                except IntegrityError:
                    db.rollback()
            result = db.execute(
                update(SyncState)
                .where(
                    SyncState.name == "jinius",
                    or_(SyncState.lease_until.is_(None), SyncState.lease_until < started),
                )
                .values(lease_until=started + timedelta(minutes=10), lease_token=token)
            )
            if result.rowcount != 1:
                raise DomainError("sync_running", "Another synchronization is in progress")
            cursor = db.get(SyncState, "jinius").cursor
            db.commit()
        imported = refreshed = 0
        try:
            seen = set()
            for raw in self.jinius.list_payable(cursor):
                self._renew(token)
                external_id = str(raw.get("id") or raw.get("invoiceId") or "")
                if not raw.get("lineItems"):
                    raw = self.jinius.get_invoice(external_id)
                with self.sessions() as db:
                    invoice = ingest_invoice(db, raw)
                    db.commit()
                    seen.add(invoice.external_id)
                    imported += 1
                if self.on_import:
                    self.on_import(invoice.id)
            # A WaitingApproval poll cannot observe partial/late payments by itself.
            with self.sessions() as db:
                tracked = list(
                    db.scalars(select(Invoice.external_id).where(Invoice.state != "rejected"))
                )
            for external_id in tracked:
                if external_id in seen:
                    continue
                self._renew(token)
                raw = self.jinius.get_invoice(external_id)
                with self.sessions() as db:
                    invoice = ingest_invoice(db, raw)
                    db.commit()
                    refreshed += 1
                if self.on_import:
                    self.on_import(invoice.id)
            with self.sessions() as db:
                released = db.execute(
                    update(SyncState)
                    .where(SyncState.name == "jinius", SyncState.lease_token == token)
                    .values(
                        cursor=(started - timedelta(seconds=60)).isoformat(),
                        lease_until=None,
                        lease_token=None,
                        last_success=now(),
                        last_error=None,
                    )
                )
                if released.rowcount != 1:
                    raise DomainError(
                        "sync_lease_expired", "Synchronization lease changed; cursor not advanced"
                    )
                db.commit()
            return {"imported": imported, "refreshed": refreshed, "status": "succeeded"}
        except Exception as error:
            message = error.code if isinstance(error, DomainError) else "jinius_sync_failed"
            with self.sessions() as db:
                db.execute(
                    update(SyncState)
                    .where(SyncState.name == "jinius", SyncState.lease_token == token)
                    .values(lease_until=None, lease_token=None, last_error=message)
                )
                db.commit()
            if isinstance(error, (DomainError, UpstreamError)):
                raise
            raise UpstreamError("Jinius synchronization failed; cursor was not advanced") from error

    def _renew(self, token):
        with self.sessions() as db:
            result = db.execute(
                update(SyncState)
                .where(SyncState.name == "jinius", SyncState.lease_token == token)
                .values(lease_until=now() + timedelta(minutes=10))
            )
            if result.rowcount != 1:
                raise DomainError(
                    "sync_lease_expired", "Synchronization was claimed by another worker"
                )
            db.commit()
