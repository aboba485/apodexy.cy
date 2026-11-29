import secrets
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import (
    BackgroundTasks,
    Depends,
    FastAPI,
    Header,
    HTTPException,
    Query,
    Request,
    Response,
)
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.security import APIKeyHeader, HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import case, func, select, text
from sqlalchemy.orm.exc import StaleDataError

from .analysis import AnalysisService
from .api_models import (
    AnalysisOut,
    DevicePage,
    ErrorEnvelope,
    HealthOut,
    InvoiceDetail,
    InvoicePage,
    OperationOut,
    PublicPage,
    RunOut,
    SyncOut,
)
from .auth import Actor, AuthService
from .bank_repository import payment_reconciliation_required
from .boc_api import BocPrivateHeaders, register_boc_routes
from .boc_service import BocService
from .city import CitySnapshotService
from .config import Settings
from .dashboard import month_condition
from .db import create_schema, make_database
from .errors import DomainError, UpstreamError
from .evidence import EvidenceService
from .financing import FinancingService
from .frontend_api import register_frontend_routes
from .i18n import ERROR_EL, LocaleMiddleware, choose_language
from .integrations import smart_nicosia
from .integrations.boc import BocClient
from .integrations.demo import DemoJinius, DemoSensors
from .integrations.jinius import JiniusClient
from .integrations.openai import OpenAIClient
from .mapping import apply_mapping
from .models import (
    AnalysisJob,
    Invoice,
    Operation,
    Payment,
    SourceSnapshot,
    SyncState,
    VerificationRun,
)
from .normalization import cents, normalize_invoice
from .payment_contract import PaymentContextOut, payment_capabilities
from .presentation import InvoicePresenter
from .publication import public_page, upgrade_publication_history
from .repository import add_event, ingest_invoice, require_invoice, require_version
from .schemas import (
    AdoptSourceRequest,
    AnalyzeRequest,
    ApproveRequest,
    CreateInvoiceRequest,
    EvidenceRequest,
    MappingRequest,
    PayRequest,
    ReconcileRequest,
    RejectRequest,
    VerificationResult,
)
from .sensor_api import register_sensor_routes
from .sync import SyncService
from .verification import RULES_VERSION
from .views import analysis_view, invoice_view, iso, operation_view, run_view
from .workflow import WorkflowService


def create_app(settings: Settings | None = None, *, jinius=None, sensors=None, llm=None, boc=None):
    settings = settings or Settings()
    engine, sessions = make_database(settings.database_url, private=True)
    create_schema(engine)
    upgrade_publication_history(sessions)
    jinius = jinius or (
        DemoJinius(sessions, seed=settings.smart_city_mode == "demo")
        if settings.mode == "demo"
        else JiniusClient(settings)
    )
    sensors = sensors or (DemoSensors() if settings.smart_city_mode == "demo" else smart_nicosia)
    boc_client = boc or (BocClient(settings) if settings.boc_mode == "sandbox" else None)
    bank = BocService(sessions, settings, boc_client, jinius)
    auth = AuthService(sessions, settings)
    financing = FinancingService(sessions, settings, jinius)
    presenter = InvoicePresenter(financing)
    workflow = WorkflowService(sessions, jinius, settings, boc=bank, financing=financing)
    evidence = EvidenceService(sessions, sensors, settings)
    llm = llm or (OpenAIClient(settings) if settings.agent_llm_enabled else None)
    analysis = AnalysisService(sessions, sensors, evidence, settings, llm)
    sync = SyncService(sessions, jinius, on_import=analysis.enqueue_imported)

    @asynccontextmanager
    async def lifespan(_app):
        yield
        jinius.close()
        if llm:
            llm.close()
        if boc_client:
            boc_client.close()
        engine.dispose()

    app = FastAPI(
        title="Apodeixi data API",
        version="0.3.0",
        lifespan=lifespan,
        description="Jinius invoices, immutable sensor evidence, human decisions and partial payments. "
        "Deterministic sensor verification with optional OpenAI mapping and summaries. "
        "Demo providers are explicitly synthetic.",
        responses={
            code: {"model": ErrorEnvelope}
            for code in (400, 401, 403, 404, 409, 422, 429, 500, 502, 503)
        },
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["GET", "POST", "PATCH"],
        allow_headers=[
            "Content-Type",
            "X-API-Key",
            "Idempotency-Key",
            "Authorization",
            "Accept-Language",
        ],
    )
    app.add_middleware(BocPrivateHeaders)
    app.add_middleware(LocaleMiddleware)
    app.state.settings, app.state.sessions, app.state.engine = settings, sessions, engine
    app.state.jinius, app.state.sensors = jinius, sensors
    app.state.city = CitySnapshotService(sessions, sensors, settings)
    app.state.workflow, app.state.evidence, app.state.sync = workflow, evidence, sync
    app.state.analysis, app.state.llm = analysis, llm
    app.state.boc = bank
    app.state.auth, app.state.financing, app.state.presenter = auth, financing, presenter

    @app.exception_handler(DomainError)
    async def domain_error(_request, error):
        return JSONResponse(
            status_code=error.status,
            content={"error": {"code": error.code, "message": error.message}},
        )

    @app.exception_handler(Exception)
    async def internal_error(request, _error):
        lang = choose_language(request.headers.get("accept-language"))
        headers = {"Content-Language": lang, "Cache-Control": "no-store", "Vary": "Accept-Language"}
        if request.headers.get("origin") in settings.cors_origins:
            headers["Access-Control-Allow-Origin"] = request.headers["origin"]
            headers["Vary"] += ", Origin"
        return JSONResponse(
            status_code=500,
            headers=headers,
            content={
                "error": {
                    "code": "internal_error",
                    "message": ERROR_EL["internal_error"]
                    if lang == "el"
                    else "Internal server error",
                }
            },
        )

    @app.exception_handler(StaleDataError)
    async def stale_database_write(_request, _error):
        return JSONResponse(
            status_code=409,
            content={
                "error": {
                    "code": "invoice_busy",
                    "message": "Invoice changed concurrently; reload before retrying",
                }
            },
        )

    @app.exception_handler(HTTPException)
    async def http_error(_request, error):
        return JSONResponse(
            status_code=error.status_code,
            content={
                "error": {
                    "code": "unauthorized" if error.status_code == 401 else "forbidden",
                    "message": str(error.detail),
                }
            },
        )

    @app.exception_handler(RequestValidationError)
    async def validation_error(_request, error):
        return JSONResponse(
            status_code=422,
            content={
                "error": {
                    "code": "validation_error",
                    "message": "Request does not match the API contract",
                    "details": [
                        {"field": list(item["loc"]), "message": item["msg"], "type": item["type"]}
                        for item in error.errors()
                    ],
                }
            },
        )

    @app.exception_handler(UpstreamError)
    async def upstream_error(_request, error):
        return JSONResponse(
            status_code=502, content={"error": {"code": "upstream_error", "message": str(error)}}
        )

    @app.exception_handler(smart_nicosia.SmartNicosiaError)
    async def sensor_error(_request, _error):
        return JSONResponse(
            status_code=502,
            content={"error": {"code": "sensor_error", "message": "Smart Nicosia is unavailable"}},
        )

    key_header = APIKeyHeader(name="X-API-Key", auto_error=False)
    bearer = HTTPBearer(auto_error=False)

    def actor(
        request: Request,
        key: Annotated[str | None, Depends(key_header)],
        credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
    ):
        if credentials:
            return auth.authenticate(credentials.credentials)
        if request.headers.get("Authorization"):
            raise HTTPException(401, "Valid bearer session required")
        roles = {
            "officer": settings.officer_api_key.get_secret_value(),
            "contractor": settings.contractor_api_key.get_secret_value(),
            "service": settings.service_api_key.get_secret_value(),
        }
        for role, expected in roles.items():
            if key and secrets.compare_digest(key.encode(), expected.encode()):
                return Actor(
                    role,
                    settings.contractor_tin if role == "contractor" else settings.municipality_tin,
                )
        raise HTTPException(401, "Valid X-API-Key required")

    def require_roles(*roles):
        def check(identity: Annotated[Actor, Depends(actor)]):
            if identity.role not in roles:
                raise HTTPException(403, "This role cannot perform this action")
            return identity

        return check

    def accessible(invoice, identity):
        if identity.role == "contractor" and invoice.contractor_key != identity.organization_id:
            raise DomainError("invoice_not_found", "Invoice not found", 404)

    IdempotencyKey = Annotated[str, Header(alias="Idempotency-Key", min_length=8, max_length=128)]
    Reader = Annotated[Actor, Depends(actor)]
    Officer = Annotated[Actor, Depends(require_roles("officer"))]
    Service = Annotated[Actor, Depends(require_roles("service"))]
    Operator = Annotated[Actor, Depends(require_roles("officer", "service"))]
    Contractor = Annotated[Actor, Depends(require_roles("contractor"))]

    @app.get("/health", response_model=HealthOut, tags=["system"])
    def health():
        with sessions() as db:
            db.execute(text("SELECT 1"))
        return {
            "status": "ok",
            "mode": settings.mode,
            "environment": settings.environment,
            "auth": {
                "scheme": "bearer",
                "password_sign_in": bool(auth.users),
                "demo_sign_in": bool(settings.demo_auth_enabled),
            },
            "smart_city_mode": settings.smart_city_mode,
            "ai_verifier_connected": analysis.status()["connected"],
            "verification_rules": RULES_VERSION,
        }

    @app.get("/api/integrations/status", tags=["integrations"])
    def integrations(_identity: Operator):
        with sessions() as db:
            state = db.get(SyncState, "jinius")
            return {
                "mode": settings.mode,
                "payments": payment_capabilities(settings),
                "jinius": {
                    "last_success": iso(state.last_success) if state else None,
                    "last_error": state.last_error if state else None,
                    "wire_schema_verified": False,
                },
                "smart_city": {
                    "provider": "demo" if settings.smart_city_mode == "demo" else "smart_nicosia"
                },
                "ai": analysis.status(),
                "boc": {
                    key: value
                    for key, value in bank.connection().items()
                    if key in {"mode", "api_family", "status", "jinius_external_settlement"}
                },
            }

    @app.post("/api/sync/jinius", response_model=SyncOut, tags=["integrations"])
    def sync_jinius(_identity: Operator):
        return sync.run()

    @app.get("/api/invoices", response_model=InvoicePage, tags=["invoices"])
    def invoices(
        identity: Reader,
        status: str | None = None,
        month: str | None = None,
        limit: int = Query(50, ge=1, le=100),
        offset: int = Query(0, ge=0),
    ):
        with sessions() as db:
            paid_totals = (
                select(Payment.invoice_id, func.sum(Payment.amount_cents).label("paid"))
                .where(Payment.status == "completed")
                .group_by(Payment.invoice_id)
                .subquery()
            )
            paid = func.coalesce(paid_totals.c.paid, 0)
            derived_status = case(
                ((Invoice.state == "rejected") | (Invoice.source_status == "Rejected"), "rejected"),
                (Invoice.source_status == "Voided", "voided"),
                (Invoice.source_conflict.is_(True), "source_changed"),
                ((paid > 0) & (paid >= Invoice.amount_cents), "paid"),
                (paid > 0, "partially_paid"),
                (Invoice.state == "approved", "approved"),
                (
                    Invoice.verification_status.in_(["fully_verified", "needs_review"]),
                    Invoice.verification_status,
                ),
                (Invoice.latest_run_id.is_not(None), "awaiting_verification"),
                else_="received",
            )
            query = select(Invoice).outerjoin(paid_totals, paid_totals.c.invoice_id == Invoice.id)
            if identity.role == "contractor":
                query = query.where(Invoice.contractor_key == identity.organization_id)
            if month is not None:
                query = query.where(month_condition(month))
            if status:
                if identity.role == "contractor":
                    derived_status = case(
                        (
                            (Invoice.state == "received")
                            & Invoice.source_conflict.is_(False)
                            & Invoice.source_status.not_in(["Rejected", "Voided"]),
                            "received",
                        ),
                        else_=derived_status,
                    )
                query = query.where(derived_status == status)
            total = db.scalar(select(func.count()).select_from(query.subquery()))
            values = db.scalars(
                query.order_by(Invoice.created_at.desc(), Invoice.id).limit(limit).offset(offset)
            )
            result = {
                "items": [presenter.view(db, invoice, actor=identity) for invoice in values],
                "total": total,
                "limit": limit,
                "offset": offset,
            }
            db.commit()
            return result

    @app.get("/api/invoices/{invoice_id}", response_model=InvoiceDetail, tags=["invoices"])
    def invoice_detail(invoice_id: str, identity: Reader):
        with sessions() as db:
            invoice = require_invoice(db, invoice_id)
            accessible(invoice, identity)
            result = presenter.view(db, invoice, actor=identity, detail=True)
            db.commit()
            return result

    @app.post(
        "/api/contractor/invoices",
        response_model=OperationOut,
        tags=["invoices"],
        responses={202: {"model": OperationOut}},
    )
    def create_invoice(
        request: CreateInvoiceRequest, key: IdempotencyKey, identity: Contractor, response: Response
    ):
        if (
            normalize_invoice({**request.payload, "id": "scope-validation"})["contractor_key"]
            != identity.organization_id
        ):
            raise DomainError(
                "seller_mismatch", "Invoice seller must match the session organisation", 403
            )
        result = workflow.perform("create", None, request, key, identity.role)
        response.status_code = 200 if result["status"] in {"succeeded", "failed"} else 202
        return result

    @app.post("/api/invoices/{invoice_id}/refresh", response_model=InvoiceDetail, tags=["invoices"])
    def refresh_invoice(invoice_id: str, _identity: Operator):
        return workflow.refresh(invoice_id)

    @app.get(
        "/api/invoices/{invoice_id}/payment-context",
        response_model=PaymentContextOut,
        tags=["payments"],
        description="Refresh Jinius and return a read-only bank integration snapshot. "
        "Does not reserve funds or authorize payment; bank/account readiness is not checked.",
    )
    def invoice_payment_context(invoice_id: str, _identity: Officer):
        return workflow.payment_context(invoice_id)

    @app.get("/api/invoices/{invoice_id}/source", tags=["invoices"])
    def invoice_source(invoice_id: str, _identity: Operator):
        with sessions() as db:
            invoice = require_invoice(db, invoice_id)
            snapshots = db.scalars(
                select(SourceSnapshot)
                .where(SourceSnapshot.invoice_id == invoice.id)
                .order_by(SourceSnapshot.observed_at, SourceSnapshot.id)
            )
            return {
                "latest": invoice.raw,
                "snapshots": [
                    {
                        "id": snapshot.id,
                        "fingerprint": snapshot.fingerprint,
                        "observed_at": iso(snapshot.observed_at),
                        "document": snapshot.raw,
                    }
                    for snapshot in snapshots
                ],
            }

    @app.patch(
        "/api/invoices/{invoice_id}/lines/{line_id}/device",
        response_model=InvoiceDetail,
        tags=["evidence"],
    )
    def map_device(invoice_id: str, line_id: str, request: MappingRequest, identity: Operator):
        if request.device_id not in {d["name"] for d in sensors.list_devices()}:
            raise DomainError("device_not_found", "Choose a device from the device catalog", 422)
        return apply_mapping(
            sessions, invoice_id, request.version, {line_id: request.device_id}, identity.role
        )

    @app.post(
        "/api/invoices/{invoice_id}/evidence",
        response_model=RunOut,
        status_code=202,
        tags=["evidence"],
    )
    def collect_evidence(
        invoice_id: str, request: EvidenceRequest, tasks: BackgroundTasks, identity: Operator
    ):
        run_id = evidence.enqueue(invoice_id, request.version, identity.role)
        with sessions() as db:
            result = run_view(db, db.get(VerificationRun, run_id))
        tasks.add_task(evidence.collect, run_id)
        return result

    @app.post(
        "/api/invoices/{invoice_id}/analyze",
        response_model=AnalysisOut,
        status_code=202,
        responses={200: {"model": AnalysisOut}},
        tags=["analysis"],
        description="Collect sensors, apply deterministic rules and optionally call OpenAI. "
        "Repeated requests reuse the current job; force=true explicitly requests a fresh analysis.",
    )
    def analyze_invoice(
        invoice_id: str,
        request: AnalyzeRequest,
        tasks: BackgroundTasks,
        identity: Operator,
        response: Response,
    ):
        result = analysis.enqueue(invoice_id, request.version, identity.role, force=request.force)
        if result["status"] in {"queued", "running"}:
            tasks.add_task(analysis.process, result["id"])
        else:
            response.status_code = 200
        return result

    @app.get("/api/analyses/{analysis_id}", response_model=AnalysisOut, tags=["analysis"])
    def get_analysis(analysis_id: str, _identity: Operator):
        with sessions() as db:
            job = db.get(AnalysisJob, analysis_id)
            if job is None:
                raise DomainError("analysis_not_found", "Analysis not found", 404)
            return analysis_view(job)

    @app.get("/api/verification-runs", response_model=list[RunOut], tags=["agent interface"])
    def ready_runs(_identity: Service, status: str = "ready", limit: int = Query(20, ge=1, le=100)):
        with sessions() as db:
            runs = db.scalars(
                select(VerificationRun)
                .join(Invoice, Invoice.id == VerificationRun.invoice_id)
                .where(
                    VerificationRun.status == status,
                    Invoice.latest_run_id == VerificationRun.id,
                    Invoice.version == VerificationRun.invoice_version,
                )
                .order_by(VerificationRun.created_at)
                .limit(limit)
            )
            return [run_view(db, run) for run in runs]

    @app.get("/api/verification-runs/{run_id}", response_model=RunOut, tags=["evidence"])
    def get_run(run_id: str, _identity: Operator):
        with sessions() as db:
            run = db.get(VerificationRun, run_id)
            if run is None:
                raise DomainError("run_not_found", "Verification run not found", 404)
            return run_view(db, run)

    @app.post(
        "/api/verification-runs/{run_id}/result", response_model=RunOut, tags=["agent interface"]
    )
    def store_result(run_id: str, request: VerificationResult, identity: Service):
        return evidence.submit_result(run_id, request, identity.role)

    @app.post(
        "/api/invoices/{invoice_id}/approve",
        response_model=OperationOut,
        tags=["decisions"],
        responses={202: {"model": OperationOut}},
    )
    def approve(
        invoice_id: str,
        request: ApproveRequest,
        key: IdempotencyKey,
        identity: Officer,
        response: Response,
    ):
        result = workflow.perform("approve", invoice_id, request, key, identity.role)
        response.status_code = 200 if result["status"] in {"succeeded", "failed"} else 202
        return result

    @app.post(
        "/api/invoices/{invoice_id}/reject",
        response_model=OperationOut,
        tags=["decisions"],
        responses={202: {"model": OperationOut}},
    )
    def reject(
        invoice_id: str,
        request: RejectRequest,
        key: IdempotencyKey,
        identity: Officer,
        response: Response,
    ):
        result = workflow.perform("reject", invoice_id, request, key, identity.role)
        response.status_code = 200 if result["status"] in {"succeeded", "failed"} else 202
        return result

    @app.post(
        "/api/invoices/{invoice_id}/pay",
        response_model=OperationOut,
        tags=["payments"],
        responses={202: {"model": OperationOut}},
    )
    def pay(
        invoice_id: str,
        request: PayRequest,
        key: IdempotencyKey,
        identity: Officer,
        response: Response,
    ):
        result = workflow.perform("pay", invoice_id, request, key, identity.role)
        response.status_code = 200 if result["status"] in {"succeeded", "failed"} else 202
        return result

    @app.get("/api/operations/{operation_id}", response_model=OperationOut, tags=["operations"])
    def get_operation(operation_id: str, identity: Reader):
        with sessions() as db:
            operation = db.get(Operation, operation_id)
            if operation is None or (
                identity.role == "contractor"
                and operation.actor not in {"contractor", "contractor:" + identity.organization_id}
            ):
                raise DomainError("operation_not_found", "Operation not found", 404)
            if identity.role == "contractor":
                if operation.invoice_id:
                    accessible(require_invoice(db, operation.invoice_id), identity)
                elif (
                    normalize_invoice(
                        {**operation.request.get("payload", {}), "id": "scope-validation"}
                    )["contractor_key"]
                    != identity.organization_id
                ):
                    raise DomainError("operation_not_found", "Operation not found", 404)
            return operation_view(operation)

    @app.post(
        "/api/operations/{operation_id}/reconcile", response_model=OperationOut, tags=["operations"]
    )
    def reconcile(operation_id: str, request: ReconcileRequest, _identity: Officer):
        return workflow.reconcile(
            operation_id, request.external_payment_id, request.external_invoice_id
        )

    @app.post(
        "/api/invoices/{invoice_id}/adopt-source-change",
        response_model=InvoiceDetail,
        tags=["decisions"],
    )
    def adopt_source(invoice_id: str, request: AdoptSourceRequest, identity: Officer):
        with sessions() as db:
            invoice = require_invoice(db, invoice_id)
            require_version(invoice, request.version)
            offer = financing.current(db, invoice)
            if offer and offer.status in {"accepted", "paid", "unknown"}:
                raise DomainError(
                    "financing_locked", "Settle the existing financing before replacing its source"
                )
            if payment_reconciliation_required(db, invoice_id):
                raise DomainError(
                    "payment_reconciliation_required", "Correlate bank and Jinius receipts first"
                )
            if not invoice.source_conflict or invoice.pending_operation_id:
                raise DomainError(
                    "source_not_resolvable",
                    "Requires a source conflict with no unresolved operation",
                )
            view = invoice_view(db, invoice)
            if view["reserved_amount"] != "0.00":
                raise DomainError("payments_pending", "Reconcile outstanding payments first")
            normalized = normalize_invoice(invoice.raw)
            if normalized["amount_cents"] < cents(view["paid_amount"]):
                raise DomainError(
                    "source_below_paid", "Changed invoice total is below money already paid"
                )
            add_event(
                db,
                invoice.id,
                "source_change_adopted",
                identity.role,
                note=request.note,
                previous_approved_amount=view["approved_amount"],
                previous_version=invoice.version,
            )
            invoice.state, invoice.source_conflict, invoice.source_fingerprint = (
                "received",
                False,
                "",
            )
            invoice.approved_cents, invoice.decision_note = None, None
            ingest_invoice(db, invoice.raw)
            db.commit()
            return invoice_view(db, invoice, detail=True)

    @app.get("/api/devices", response_model=DevicePage, tags=["smart city"])
    def devices(
        _identity: Reader,
        device_type: str | None = None,
        q: str = "",
        limit: int = Query(100, ge=1, le=1000),
        offset: int = Query(0, ge=0),
    ):
        values = sensors.list_devices(device_type)
        values = [value for value in values if q.lower() in (value.get("name") or "").lower()]
        return {
            "items": values[offset : offset + limit],
            "total": len(values),
            "limit": limit,
            "offset": offset,
        }

    @app.get("/api/public/invoices", response_model=PublicPage, tags=["public"])
    def public_invoices(limit: int = Query(50, ge=1, le=100), offset: int = Query(0, ge=0)):
        with sessions() as db:
            return public_page(db, limit, offset)

    register_sensor_routes(app, sensors, settings, actor)
    register_boc_routes(app, bank, Officer)
    register_frontend_routes(
        app,
        settings,
        sessions,
        auth,
        financing,
        presenter,
        Reader,
        Officer,
        Contractor,
        invoices,
        invoice_detail,
    )
    return app
