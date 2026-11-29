"""Session-scoped frontend reads, aggregates and explicitly isolated demo controls."""

from typing import Annotated, Literal

from fastapi import Header, Query, Request, Response
from pydantic import Field, SecretStr
from sqlalchemy import select

from .api_models import InvoiceDetail, InvoicePage, OperationOut
from .auth import SessionOut, TokenOut, session_view
from .city import city_devices
from .dashboard import officer_summary, public_summary, workspace
from .db import Base
from .errors import DomainError
from .frontend_models import (
    CityDevices,
    FinancingOfferOut,
    OfficerSummary,
    PublicMonths,
    PublicSummary,
    WorkspaceOut,
)
from .integrations.demo import DemoJinius
from .models import BocConnection, DemoDocument, FinancingOffer, Invoice, Operation
from .schemas import StrictModel


class SignInRequest(StrictModel):
    username: str = Field(min_length=1, max_length=100)
    password: SecretStr = Field(min_length=1, max_length=1024)


class DemoSignInRequest(StrictModel):
    role: Literal["officer", "contractor"]


class AcceptAdvanceRequest(StrictModel):
    version: int = Field(ge=1)


def register_frontend_routes(
    app,
    settings,
    sessions,
    auth,
    financing,
    presenter,
    Reader,
    Officer,
    Contractor,
    list_invoices,
    invoice_detail,
):
    Key = Annotated[str, Header(alias="Idempotency-Key", min_length=8, max_length=128)]

    @app.post("/api/auth/sign-in", response_model=TokenOut, tags=["sessions"])
    def sign_in(body: SignInRequest, request: Request):
        return auth.sign_in(
            body.username,
            body.password.get_secret_value(),
            request.client.host if request.client else "unknown",
        )

    @app.get("/api/auth/session", response_model=SessionOut, tags=["sessions"])
    def current_session(identity: Reader):
        return session_view(identity)

    @app.post("/api/auth/sign-out", tags=["sessions"])
    def sign_out(identity: Reader):
        return auth.sign_out(identity)

    @app.get("/api/me/invoices", response_model=InvoicePage, tags=["contractor"])
    def own_invoices(
        identity: Contractor,
        status: str | None = None,
        month: str | None = None,
        limit: int = Query(50, ge=1, le=100),
        offset: int = Query(0, ge=0),
    ):
        return list_invoices(identity, status=status, month=month, limit=limit, offset=offset)

    @app.get("/api/me/invoices/{invoice_id}", response_model=InvoiceDetail, tags=["contractor"])
    def own_invoice(invoice_id: str, identity: Contractor):
        return invoice_detail(invoice_id, identity)

    @app.get(
        "/api/me/invoices/{invoice_id}/financing",
        response_model=FinancingOfferOut | None,
        tags=["financing"],
    )
    def own_financing(invoice_id: str, identity: Contractor):
        with sessions() as db:
            invoice = db.get(Invoice, invoice_id)
            if not invoice or invoice.contractor_key != identity.organization_id:
                raise DomainError("invoice_not_found", "Invoice not found", 404)
            offer = financing.offer(db, invoice)
            result = financing.view(db, offer, invoice) if offer else None
            db.commit()
            return result

    @app.get("/api/financing/{offer_id}", response_model=FinancingOfferOut, tags=["financing"])
    def get_financing(offer_id: str, identity: Reader):
        with sessions() as db:
            offer = db.get(FinancingOffer, offer_id)
            invoice = db.get(Invoice, offer.invoice_id) if offer else None
            if not invoice or (
                identity.role == "contractor" and invoice.contractor_key != identity.organization_id
            ):
                raise DomainError("financing_not_found", "Financing offer not found", 404)
            return financing.view(db, offer, invoice)

    @app.post(
        "/api/financing/{offer_id}/accept",
        response_model=OperationOut,
        tags=["financing"],
        responses={202: {"model": OperationOut}},
    )
    def accept_advance(
        offer_id: str,
        body: AcceptAdvanceRequest,
        key: Key,
        identity: Contractor,
        response: Response,
    ):
        result = financing.accept(offer_id, body.version, key, identity.organization_id)
        response.status_code = 200 if result["status"] in {"succeeded", "failed"} else 202
        return result

    @app.get("/api/workspace", response_model=WorkspaceOut, tags=["frontend"])
    def get_workspace(identity: Reader):
        with sessions() as db:
            return workspace(db, settings, financing, identity)

    @app.get("/api/city/devices", response_model=CityDevices, tags=["frontend"])
    def get_city_devices(identity: Reader):
        """The map of a workspace, from the saved snapshot only: no call to the sensor provider.

        An officer gets every device. A contractor gets only the devices their own invoices
        name that are faulty or silent; the session decides whose, no id is sent.
        """
        with sessions() as db:
            return city_devices(
                db, identity.organization_id if identity.role == "contractor" else None
            )

    @app.get("/api/officer/summary", response_model=OfficerSummary, tags=["frontend"])
    def get_officer_summary(identity: Officer, month: str | None = None):
        with sessions() as db:
            return officer_summary(db, month)

    @app.get("/api/public/summary", response_model=PublicSummary, tags=["public"])
    def get_public_summary(month: str | None = None):
        with sessions() as db:
            return public_summary(db, settings, month)

    @app.get("/api/public/months", response_model=PublicMonths, tags=["public"])
    def get_public_months():
        with sessions() as db:
            return {"months": public_summary(db, settings, None)["months"]}

    if settings.demo_auth_enabled:

        @app.post(
            "/api/demo/sign-in",
            response_model=TokenOut,
            tags=["demo only"],
            openapi_extra={"x-demo-only": True},
        )
        def demo_sign_in(body: DemoSignInRequest):
            return auth.demo_sign_in(body.role)

        @app.post("/api/demo/reset", tags=["demo only"], openapi_extra={"x-demo-only": True})
        def reset_demo(identity: Officer):
            with sessions() as db:
                if db.bind.dialect.name == "sqlite":
                    db.connection().exec_driver_sql("BEGIN IMMEDIATE")
                if (
                    db.scalar(select(BocConnection.id).limit(1))
                    or any(
                        invoice.raw.get("origin") != "synthetic_demo"
                        for invoice in db.scalars(select(Invoice))
                    )
                    or any(
                        doc.raw.get("origin") != "synthetic_demo"
                        for doc in db.scalars(select(DemoDocument))
                    )
                    or db.scalar(
                        select(Operation.id).where(Operation.invoice_id.is_(None)).limit(1)
                    )
                ):
                    raise DomainError(
                        "demo_reset_not_safe",
                        "This database contains non-demo or unresolved external history",
                    )
                for table in reversed(Base.metadata.sorted_tables):
                    if table.name not in {"auth_sessions", "auth_login_attempts"}:
                        db.execute(table.delete())
                db.commit()
            DemoJinius(sessions).close()
            result = app.state.sync.run()
            return {"status": "reset", "imported": result["imported"]}
