from datetime import UTC, datetime

from sqlalchemy import select

from .bank_repository import payment_reconciliation_required
from .i18n import language, summary_text
from .models import (
    AnalysisJob,
    BocPayment,
    Event,
    Evidence,
    InvoiceLine,
    Operation,
    Payment,
    VerificationRun,
)
from .normalization import money


def iso(value: datetime | None):
    return value.replace(tzinfo=UTC).isoformat() if value is not None else None


def payment_view(payment, bank=None, operation=None):
    return {
        "id": payment.id,
        "external_id": payment.external_id,
        "amount": money(payment.amount_cents),
        "currency": payment.currency,
        "status": payment.status,
        "reference": payment.reference,
        "created_at": iso(payment.created_at),
        "updated_at": iso(payment.updated_at),
        "executor": "boc" if bank else "jinius",
        "provider_payment_id": bank.bank_payment_id if bank else payment.external_id,
        "bank_stage": bank.stage if bank else None,
        "jinius_sync_status": bank.jinius_sync_status if bank else None,
        "payee": (operation.request.get("payment_payee", "contractor") if operation else "unknown"),
        "payee_name": operation.request.get("payment_payee_name") if operation else None,
    }


def operation_view(operation: Operation):
    return {
        "id": operation.id,
        "invoice_id": operation.invoice_id,
        "action": operation.action,
        "status": operation.status,
        "error": operation.error,
        "created_at": iso(operation.created_at),
        "updated_at": iso(operation.updated_at),
        "payment_executor": operation.request.get("payment_executor"),
        "bank_stage": (operation.response or {}).get("bank_stage")
        if isinstance(operation.response, dict)
        else None,
    }


def analysis_view(job: AnalysisJob):
    llm = {key: value for key, value in job.data.get("llm", {}).items() if key != "credential_tag"}
    llm["calls"] = {
        phase: {key: value for key, value in call.items() if key != "payload"}
        for phase, call in llm.get("calls", {}).items()
    }
    report = job.data.get("report")
    localized = job.data.get("localized_summaries", {}).get(language())
    return {
        "id": job.id,
        "invoice_id": job.invoice_id,
        "version": job.invoice_version,
        "run_id": job.run_id,
        "status": job.status,
        "error": job.error,
        "created_at": iso(job.created_at),
        "completed_at": iso(job.completed_at),
        "report": report,
        "summary": localized
        or (
            summary_text(
                report["billed_amount"],
                report["verified_amount"],
                report["counts"],
                report["currency"],
            )
            if report
            else None
        ),
        "summary_language": language(),
        "summary_source": "openai" if localized else "rules" if report else None,
        "mapping": job.data.get("mapping", []),
        "llm": llm,
    }


def run_view(db, run: VerificationRun):
    evidence = db.scalars(select(Evidence).where(Evidence.run_id == run.id).order_by(Evidence.id))
    return {
        "id": run.id,
        "invoice_id": run.invoice_id,
        "version": run.invoice_version,
        "status": run.status,
        "created_at": iso(run.created_at),
        "completed_at": iso(run.completed_at),
        "result": run.result,
        "evidence": [
            {
                "id": e.id,
                "line_id": e.line_id,
                "device_id": e.device_id,
                "status": e.status,
                "data": e.data,
                "captured_at": iso(e.captured_at),
            }
            for e in evidence
        ],
    }


def invoice_view(db, invoice, *, detail=False):
    payments = list(db.scalars(select(Payment).where(Payment.invoice_id == invoice.id)))
    paid = sum(p.amount_cents for p in payments if p.status == "completed")
    reserved = sum(
        p.amount_cents
        for p in payments
        if p.status in {"sending", "pending", "unknown", "submitted"}
    )
    if invoice.state == "rejected" or invoice.source_status == "Rejected":
        status = "rejected"
    elif invoice.source_status == "Voided":
        status = "voided"
    elif invoice.source_conflict:
        status = "source_changed"
    elif paid > 0 and paid >= invoice.amount_cents:
        status = "paid"
    elif paid:
        status = "partially_paid"
    elif invoice.state == "approved":
        status = "approved"
    elif invoice.verification_status in {"fully_verified", "needs_review"}:
        status = invoice.verification_status
    elif invoice.latest_run_id:
        status = "awaiting_verification"
    else:
        status = "received"
    result = {
        "id": invoice.id,
        "external_id": invoice.external_id,
        "number": invoice.number,
        "contractor": invoice.contractor,
        "contract_number": invoice.contract_number,
        "currency": invoice.currency,
        "amount": money(invoice.amount_cents),
        "verified_amount": money(invoice.verified_cents),
        "approved_amount": money(invoice.approved_cents),
        "paid_amount": money(paid),
        "outstanding_amount": money(max(0, invoice.amount_cents - paid)),
        "approved_remaining": money(max(0, (invoice.approved_cents or 0) - paid - reserved)),
        "reserved_amount": money(reserved),
        "status": status,
        "source_status": invoice.source_status,
        "approved_settled": invoice.approved_cents is not None and paid >= invoice.approved_cents,
        "source_conflict": invoice.source_conflict,
        "pricing_supported": invoice.pricing_supported,
        "verification_status": invoice.verification_status,
        "version": invoice.version,
        "period": {"start_date": invoice.period_start, "end_date": invoice.period_end},
        "decision_note": invoice.decision_note,
        "summary": invoice.summary,
        "latest_run_id": invoice.latest_run_id,
        "pending_operation_id": invoice.pending_operation_id,
        "created_at": iso(invoice.created_at),
        "updated_at": iso(invoice.updated_at),
        "payment_reconciliation_required": payment_reconciliation_required(db, invoice.id),
    }
    if detail:
        run = db.get(VerificationRun, invoice.latest_run_id) if invoice.latest_run_id else None
        verdicts = (
            {line["line_id"]: line for line in (run.result or {}).get("lines", [])} if run else {}
        )
        lines = db.scalars(
            select(InvoiceLine)
            .where(
                InvoiceLine.invoice_id == invoice.id, InvoiceLine.invoice_version == invoice.version
            )
            .order_by(InvoiceLine.position)
        )
        result["lines"] = [
            {
                "id": line.id,
                "position": line.position,
                "code": line.code,
                "device_id": line.device_id,
                "description": line.description,
                "quantity": line.quantity,
                "unit": line.unit,
                "unit_price": line.unit_price,
                "amount": money(line.amount_cents),
                "verification": verdicts.get(line.id),
            }
            for line in lines
        ]
        result["payments"] = [
            payment_view(
                p,
                db.get(BocPayment, p.operation_id) if p.operation_id else None,
                db.get(Operation, p.operation_id) if p.operation_id else None,
            )
            for p in payments
        ]
        result["events"] = [
            {
                "id": e.id,
                "kind": e.kind,
                "actor": e.actor,
                "data": e.data,
                "created_at": iso(e.created_at),
            }
            for e in db.scalars(
                select(Event)
                .where(Event.invoice_id == invoice.id)
                .order_by(Event.created_at, Event.id)
            )
        ]
        result["verification"] = run_view(db, run) if run else None
        analysis = db.scalar(
            select(AnalysisJob)
            .where(AnalysisJob.invoice_id == invoice.id)
            .order_by(AnalysisJob.created_at.desc(), AnalysisJob.id.desc())
        )
        result["analysis"] = analysis_view(analysis) if analysis else None
    return result
