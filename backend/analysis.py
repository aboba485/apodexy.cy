"""Durable analysis orchestration. This service has no financial provider client.

One invoice version, immutable evidence, deterministic verdicts, at most one
mapping and one summary request. A lost model response is not billed again on
automatic recovery: it falls back to rules until an explicit force re-analysis.
"""

import hashlib
import re
from collections import Counter
from copy import deepcopy
from datetime import timedelta
from uuid import uuid4

from sqlalchemy import and_, exists, func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm.exc import StaleDataError

from .errors import DomainError, UpstreamError
from .integrations.llm import ModelError
from .integrations.smart_nicosia import SmartNicosiaError
from .mapping import apply_mapping
from .models import AnalysisJob, Evidence, Invoice, InvoiceLine, VerificationRun, now
from .normalization import fingerprint, money
from .repository import add_event, current_lines, require_invoice, require_version
from .schemas import VerificationResult
from .verification import evaluate
from .views import analysis_view


def mentioned_ids(text, catalog):
    return {
        name for name in catalog if re.search(r"(?<![\w-])" + re.escape(name) + r"(?![\w-])", text)
    }


class AnalysisService:
    def __init__(self, sessions, sensors, evidence, settings, llm=None):
        self.sessions, self.sensors, self.evidence = sessions, sensors, evidence
        self.settings, self.llm = settings, llm

    def _llm_state(self):
        credential = self.settings.openai_api_key.get_secret_value()
        return {
            "provider": "openai",
            "enabled": self.settings.agent_llm_enabled,
            "model": self.settings.openai_model if self.settings.agent_llm_enabled else None,
            "reasoning_effort": self.settings.openai_reasoning_effort
            if self.settings.agent_llm_enabled
            else None,
            "credential_tag": hashlib.sha256(credential.encode()).hexdigest(),
            "status": "pending" if self.settings.agent_llm_enabled else "disabled",
            "summary_source": "rules",
            "calls": {},
        }

    def _same_llm_config(self, state):
        current = self._llm_state()
        return all(
            state.get(key) == current[key]
            for key in ("provider", "enabled", "model", "reasoning_effort", "credential_tag")
        )

    def enqueue(self, invoice_id, version, actor, *, force=False):
        try:
            with self.sessions() as db:
                invoice = require_invoice(db, invoice_id)
                require_version(invoice, version)
                if (
                    invoice.state != "received"
                    or invoice.pending_operation_id
                    or invoice.source_conflict
                    or invoice.source_status != "WaitingApproval"
                ):
                    raise DomainError(
                        "invoice_locked",
                        "Analysis requires an undecided WaitingApproval invoice without a source conflict",
                    )
                if len(current_lines(db, invoice)) > self.settings.agent_max_lines:
                    raise DomainError(
                        "analysis_limit", "Invoice exceeds the configured analysis line limit", 422
                    )
                active = db.scalar(
                    select(AnalysisJob).where(AnalysisJob.active_invoice_id == invoice_id)
                )
                if active:
                    if active.invoice_version == version and self._same_llm_config(
                        active.data.get("llm", {})
                    ):
                        return analysis_view(active)
                    active.status, active.active_invoice_id = "superseded", None
                    active.lease_token, active.lease_until = None, None
                    db.flush()
                previous = db.scalar(
                    select(AnalysisJob)
                    .where(
                        AnalysisJob.invoice_id == invoice_id,
                        AnalysisJob.invoice_version == version,
                    )
                    .order_by(AnalysisJob.created_at.desc(), AnalysisJob.id.desc())
                )
                if (
                    previous
                    and not force
                    and previous.run_id == invoice.latest_run_id
                    and previous.status in {"completed", "failed"}
                    and self._same_llm_config(previous.data.get("llm", {}))
                ):
                    return analysis_view(previous)
                job = AnalysisJob(
                    invoice_id=invoice_id,
                    invoice_version=version,
                    active_invoice_id=invoice_id,
                    status="queued",
                    data={"llm": self._llm_state(), "mapping": []},
                )
                db.add(job)
                db.flush()
                add_event(
                    db, invoice_id, "analysis_requested", actor, analysis_id=job.id, version=version
                )
                db.commit()
                return analysis_view(job)
        except IntegrityError:
            with self.sessions() as db:
                active = db.scalar(
                    select(AnalysisJob).where(AnalysisJob.active_invoice_id == invoice_id)
                )
                if (
                    active
                    and active.invoice_version == version
                    and self._same_llm_config(active.data.get("llm", {}))
                ):
                    return analysis_view(active)
            raise DomainError(
                "invoice_busy", "Another analysis request changed this invoice"
            ) from None

    def _save(self, job_id, token, *, data=None, **changes):
        with self.sessions() as db:
            values = {"lease_until": now() + timedelta(minutes=30), **changes}
            if data is not None:
                values["data"] = deepcopy(data)
            changed = db.execute(
                update(AnalysisJob)
                .where(
                    AnalysisJob.id == job_id,
                    AnalysisJob.status == "running",
                    AnalysisJob.lease_token == token,
                )
                .values(**values)
            )
            if changed.rowcount != 1:
                raise DomainError("analysis_lease_lost", "This analysis is owned by another worker")
            db.commit()

    def _context(self, job_id):
        with self.sessions() as db:
            job = db.get(AnalysisJob, job_id)
            if not self._same_llm_config(job.data.get("llm", {})):
                raise DomainError(
                    "analysis_config_changed",
                    "Provider or model configuration changed; request a new analysis",
                )
            invoice = require_invoice(db, job.invoice_id)
            require_version(invoice, job.invoice_version)
            if (
                invoice.state != "received"
                or invoice.pending_operation_id
                or invoice.source_conflict
                or invoice.source_status != "WaitingApproval"
            ):
                raise DomainError("invoice_locked", "Invoice changed during analysis")
            lines = current_lines(db, invoice)
            if job.run_id and invoice.latest_run_id != job.run_id:
                raise DomainError("superseded_run", "Another snapshot replaced this analysis")
            return invoice, lines

    def _call(self, job_id, token, data, phase, method, payload):
        state = data["llm"]
        if not state["enabled"] or self.llm is None:
            return None
        if not self._same_llm_config(state):
            state["status"] = "failed"
            self._save(job_id, token, data=data)
            return None
        existing = state["calls"].get(phase)
        if existing:
            if existing["status"] == "succeeded":
                return existing["payload"]
            if existing["status"] == "started":
                existing.update(
                    status="failed",
                    error="interrupted",
                    message="Model response was interrupted; no automatic retry",
                )
                state["status"] = "failed"
                self._save(job_id, token, data=data)
            return None
        if state["status"] in {"failed", "partial"}:
            return None  # e.g. a 429 during mapping must not cause a second paid request.
        state["calls"][phase] = {"status": "started", "input_hash": fingerprint(payload)}
        self._save(job_id, token, data=data)  # persist BEFORE contacting the model
        self._context(job_id)
        try:
            response = method(payload) if phase == "summary" else method(**payload)
            state["calls"][phase].update(
                status="succeeded", payload=response.payload, **response.metadata
            )
            state["status"] = "succeeded"
        except ModelError as error:
            state["calls"][phase].update(status="failed", error=error.code, message=str(error))
            state["calls"][phase].update(error.details)
            state["status"] = (
                "partial"
                if any(c["status"] == "succeeded" for c in state["calls"].values())
                else "failed"
            )
        self._save(job_id, token, data=data)
        return state["calls"][phase].get("payload")

    def _map(self, job_id, token, data, invoice, lines):
        if data.get("mapping_done"):
            return
        try:
            catalog = {d["name"]: d for d in self.sensors.list_devices()}
        except (SmartNicosiaError, UpstreamError):
            data["mapping_done"] = True
            self._save(job_id, token, data=data)
            return
        unresolved = [line for line in lines if line.device_id not in catalog]
        if not unresolved:
            data["mapping_done"] = True
            self._save(job_id, token, data=data)
            return
        candidates = [
            {"name": name, "type": device["type"]}
            for name, device in sorted(catalog.items())
            if device["type"] in {"Lighting", "Wastebin"}
        ]
        payload = {
            "lines": [
                {"line_id": line.id, "description": line.description[:2000], "code": line.code}
                for line in unresolved
            ],
            "devices": candidates,
        }
        output = self._call(
            job_id, token, data, "mapping", self.llm.map_lines if self.llm else None, payload
        )
        by_id = {line.id: line for line in unresolved}
        source = "openai" if output else "source_id"
        proposals = (
            output["mappings"]
            if output
            else [
                {
                    "line_id": line.id,
                    "device_id": next(iter(ids))
                    if len(ids := mentioned_ids(line.description, catalog)) == 1
                    else None,
                    "source_quote": line.description[:2000],
                    "explanation": "Exact device ID in source description",
                }
                for line in unresolved
            ]
        )
        ids = Counter(proposal["line_id"] for proposal in proposals)
        mapping, reviewed = {}, []
        occupied = Counter(line.device_id for line in lines if line.device_id in catalog)
        for proposal in proposals:
            line = by_id.get(proposal["line_id"])
            device_id, quote = proposal["device_id"], proposal["source_quote"]
            # Model inference alone cannot establish a financial evidence link. Auto-apply
            # only a unique exact ID anchored to the source; leave inference for the officer.
            accepted = bool(
                line
                and not line.device_id
                and ids[line.id] == 1
                and device_id in catalog
                and quote
                and quote in line.description
                and device_id in mentioned_ids(quote, catalog)
                and mentioned_ids(line.description, catalog) == {device_id}
                and not occupied[device_id]
            )
            reviewed.append(
                {
                    **proposal,
                    "mapped_by": source,
                    "applied": accepted,
                    "requires_officer": not accepted,
                }
            )
            if accepted:
                mapping[line.id] = device_id
                occupied[device_id] += 1
        data["mapping"], data["mapping_done"] = reviewed, True
        if mapping:
            self._context(job_id)
            updated = apply_mapping(
                self.sessions,
                invoice.id,
                invoice.version,
                mapping,
                "agent",
                provenance={"analysis_id": job_id, "mapped_by": source},
            )
            self._save(job_id, token, data=data, invoice_version=updated["version"])
        else:
            self._save(job_id, token, data=data)

    def process(self, job_id):
        token = str(uuid4())
        with self.sessions() as db:
            claimed = db.execute(
                update(AnalysisJob)
                .where(
                    AnalysisJob.id == job_id,
                    or_(
                        AnalysisJob.status == "queued",
                        and_(AnalysisJob.status == "running", AnalysisJob.lease_until < now()),
                    ),
                )
                .values(
                    status="running", lease_token=token, lease_until=now() + timedelta(minutes=30)
                )
            )
            if claimed.rowcount != 1:
                return
            job = db.get(AnalysisJob, job_id)
            data, run_id = deepcopy(job.data), job.run_id
            db.commit()
        try:
            invoice, lines = self._context(job_id)
            if not run_id:
                self._map(job_id, token, data, invoice, lines)
                invoice, lines = self._context(job_id)
                run_id = self.evidence.enqueue(invoice.id, invoice.version, "agent")
                self._save(job_id, token, run_id=run_id, data=data)
            self.evidence.collect(run_id, heartbeat=lambda: self._save(job_id, token))
            invoice, lines = self._context(job_id)
            with self.sessions() as db:
                run = db.get(VerificationRun, run_id)
                if run.status in {"queued", "collecting"}:
                    self._save(job_id, token, status="queued", lease_token=None, lease_until=None)
                    return
                if run.status not in {"ready", "completed"}:
                    raise DomainError("run_not_ready", "Evidence snapshot failed or was superseded")
                items = list(db.scalars(select(Evidence).where(Evidence.run_id == run_id)))
            if data.get("final_result"):
                result = VerificationResult.model_validate(data["final_result"])
            else:
                result, report = evaluate(
                    invoice, lines, items, self.settings.sensor_freshness_hours
                )
                data["report"] = report
                prompt_report = {
                    **report,
                    "lines": [
                        {**item, "device_id": line.device_id, "amount": money(line.amount_cents)}
                        for item, line in zip(report["lines"], lines, strict=True)
                    ],
                }
                output = self._call(
                    job_id,
                    token,
                    data,
                    "summary",
                    self.llm.summarize if self.llm else None,
                    prompt_report,
                )
                if output:
                    allowed = {line.id for line in lines}
                    if output["evidence_line_ids"] and set(output["evidence_line_ids"]).issubset(
                        allowed
                    ):
                        result.summary += "\n\nКомментарий ИИ: " + output["summary"]
                        data["localized_summaries"] = {"en": output["summary"]}
                        if output.get("summary_el"):
                            data["localized_summaries"]["el"] = output["summary_el"]
                        data["llm"]["summary_source"] = "openai"
                    else:
                        data["llm"]["calls"]["summary"].update(
                            status="failed",
                            error="invalid_citations",
                            message="Model referenced unknown invoice lines",
                        )
                        data["llm"]["status"] = "failed"
                data["final_result"] = result.model_dump(mode="json")
                self._save(job_id, token, data=data)
            self._context(job_id)
            self.evidence.submit_result(run_id, result, "agent")
            self._context(job_id)
            with self.sessions() as db:
                job = db.get(AnalysisJob, job_id)
                if job.lease_token != token or job.status != "running":
                    return
                job.status, job.active_invoice_id = "completed", None
                job.completed_at, job.lease_until, job.lease_token = now(), None, None
                job.data = data
                add_event(
                    db,
                    job.invoice_id,
                    "analysis_completed",
                    "agent",
                    analysis_id=job.id,
                    run_id=run_id,
                    rules_version=data["report"]["rules_version"],
                    model=data["llm"]["model"],
                    summary_source=data["llm"]["summary_source"],
                )
                db.commit()
        except (DomainError, StaleDataError) as error:
            code = error.code if isinstance(error, DomainError) else "invoice_busy"
            superseded = code in {
                "stale_version",
                "superseded_run",
                "invoice_locked",
                "invoice_busy",
                "analysis_lease_lost",
                "analysis_config_changed",
            }
            self._finish_error(job_id, token, "superseded" if superseded else "failed", code)
        except Exception:
            self._finish_error(job_id, token, "failed", "analysis_failed")

    def _finish_error(self, job_id, token, status, error):
        with self.sessions() as db:
            job = db.get(AnalysisJob, job_id)
            if job and job.lease_token == token and job.status == "running":
                job.status, job.error, job.active_invoice_id = status, error, None
                job.lease_until, job.lease_token, job.completed_at = None, None, now()
                add_event(
                    db,
                    job.invoice_id,
                    "analysis_" + status,
                    "agent",
                    analysis_id=job.id,
                    error=error,
                )
                db.commit()

    def pending_ids(self):
        with self.sessions() as db:
            return list(
                db.scalars(
                    select(AnalysisJob.id)
                    .where(
                        or_(
                            AnalysisJob.status == "queued",
                            and_(AnalysisJob.status == "running", AnalysisJob.lease_until < now()),
                        )
                    )
                    .order_by(AnalysisJob.created_at)
                    .limit(20)
                )
            )

    def enqueue_unverified(self):
        if not self.settings.agent_auto_analyze:
            return
        with self.sessions() as db:
            invoices = list(
                db.execute(
                    select(Invoice.id, Invoice.version)
                    .where(
                        Invoice.state == "received",
                        Invoice.source_status == "WaitingApproval",
                        Invoice.verification_status == "pending",
                        Invoice.source_conflict.is_(False),
                        Invoice.pending_operation_id.is_(None),
                        select(func.count(InvoiceLine.id))
                        .where(
                            InvoiceLine.invoice_id == Invoice.id,
                            InvoiceLine.invoice_version == Invoice.version,
                        )
                        .scalar_subquery()
                        <= self.settings.agent_max_lines,
                        ~exists().where(
                            AnalysisJob.invoice_id == Invoice.id,
                            AnalysisJob.invoice_version == Invoice.version,
                            AnalysisJob.status != "superseded",
                        ),
                    )
                    .order_by(Invoice.created_at, Invoice.id)
                    .limit(20)
                )
            )
        for invoice_id, version in invoices:
            try:
                self.enqueue(invoice_id, version, "system")
            except DomainError:
                continue

    def enqueue_imported(self, invoice_id):
        """Import hook: queue only a new, eligible version; never approve or pay."""
        if not self.settings.agent_auto_analyze:
            return
        with self.sessions() as db:
            invoice = require_invoice(db, invoice_id)
            if (
                invoice.state != "received"
                or invoice.source_status != "WaitingApproval"
                or invoice.verification_status != "pending"
                or invoice.source_conflict
                or invoice.pending_operation_id
                or db.scalar(
                    select(AnalysisJob.id).where(
                        AnalysisJob.invoice_id == invoice.id,
                        AnalysisJob.invoice_version == invoice.version,
                        AnalysisJob.status != "superseded",
                    )
                )
            ):
                return
            version = invoice.version
        try:
            self.enqueue(invoice_id, version, "system")
        except DomainError:
            # A concurrent decision or unsupported invoice must not abort import.
            return

    def status(self):
        state = self._llm_state()
        with self.sessions() as db:
            recent = list(
                db.scalars(select(AnalysisJob).order_by(AnalysisJob.created_at.desc()).limit(100))
            )
        last = next(
            (
                job
                for job in recent
                if self._same_llm_config(job.data.get("llm", {}))
                and job.data.get("llm", {}).get("model") == state["model"]
                and job.data.get("llm", {}).get("calls")
            ),
            None,
        )
        calls = list(last.data["llm"]["calls"].values()) if last else []
        latest_call = calls[-1] if calls else {}
        return {
            "enabled": state["enabled"],
            "provider": "openai",
            "model": state["model"],
            "connected": bool(state["enabled"] and latest_call.get("status") == "succeeded"),
            "status": last.data["llm"]["status"] if last else state["status"],
            "last_error": latest_call.get("error"),
            "last_error_details": {
                key: latest_call[key]
                for key in (
                    "http_status",
                    "provider_type",
                    "provider_code",
                    "request_id",
                    "retry_after_seconds",
                )
                if key in latest_call
            }
            if latest_call.get("error")
            else None,
            "auto_analyze": self.settings.agent_auto_analyze,
            "analyze_endpoint": "/api/invoices/{id}/analyze",
            "result_endpoint": "/api/verification-runs/{id}/result",
        }
