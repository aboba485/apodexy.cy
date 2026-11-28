"""Opaque bearer sessions: role/org come from server configuration, never sign-in input."""

import hashlib
import hmac
import json
import secrets
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Literal

from pydantic import BaseModel, Field, SecretStr, TypeAdapter
from sqlalchemy import case, update
from sqlalchemy.exc import IntegrityError

from .errors import DomainError
from .models import AuthLoginAttempt, AuthSession, now

ITERATIONS = 600_000


def utc(value):
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def password_hash(password, *, salt=None):
    salt = salt or secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), ITERATIONS).hex()
    return f"pbkdf2_sha256${ITERATIONS}${salt}${digest}"


def verify_password(password, encoded):
    try:
        algorithm, work, salt, expected = encoded.split("$")
        if algorithm != "pbkdf2_sha256" or not ITERATIONS <= int(work) <= 2_000_000:
            return False
        actual = hashlib.pbkdf2_hmac(
            "sha256", password.encode(), bytes.fromhex(salt), int(work)
        ).hex()
        return hmac.compare_digest(expected.lower(), actual)
    except (ValueError, TypeError):
        return False


class UserConfig(BaseModel):
    username: str = Field(min_length=1, max_length=100)
    password_hash: SecretStr
    role: Literal["officer", "contractor"]
    organization_id: str = Field(min_length=1, max_length=80)


@dataclass(frozen=True)
class Actor:
    role: str
    organization_id: str
    subject: str = "service-key"
    authentication: str = "api_key"
    token_hash: str | None = None
    expires_at: datetime | None = None
    demo: bool = False


class SessionOut(BaseModel):
    role: Literal["officer", "contractor", "service"]
    organization_id: str
    subject: str
    authentication: Literal["bearer", "api_key"]
    expires_at: datetime | None
    demo: bool


class TokenOut(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    session: SessionOut


def session_view(actor):
    return {key: getattr(actor, key) for key in SessionOut.model_fields}


class AuthService:
    def __init__(self, sessions, settings):
        self.sessions, self.settings = sessions, settings
        parsed = TypeAdapter(list[UserConfig]).validate_json(
            settings.auth_users_json.get_secret_value()
        )
        self.users = {u.username.strip().casefold(): u for u in parsed}
        if len(self.users) != len(parsed):
            raise ValueError("Authentication usernames must be unique")
        for user in parsed:
            if not user.username.strip() or len(user.username.strip().casefold()) > 100:
                raise ValueError("Authentication usernames cannot be blank")
            if user.role == "officer" and user.organization_id != settings.municipality_tin:
                raise ValueError("Officer accounts must belong to the configured municipality")
            encoded = user.password_hash.get_secret_value().split("$")
            if (
                len(encoded) != 4
                or encoded[0] != "pbkdf2_sha256"
                or not encoded[1].isdigit()
                or not ITERATIONS <= int(encoded[1]) <= 2_000_000
            ):
                raise ValueError(
                    "Configure PBKDF2-SHA256 password hashes with at least 600000 iterations"
                )
            try:
                if len(bytes.fromhex(encoded[2])) != 16 or len(bytes.fromhex(encoded[3])) != 32:
                    raise ValueError
            except ValueError:
                raise ValueError(
                    "Password hashes require a 16-byte salt and 32-byte digest"
                ) from None
        # Fixed valid hash makes unknown-user attempts perform the same KDF; never a usable account.
        self.dummy_hash = f"pbkdf2_sha256${ITERATIONS}$" + "00" * 16 + "$" + "00" * 32

    def _tag(self, user):
        return hashlib.sha256(
            json.dumps(
                {
                    "role": user.role,
                    "org": user.organization_id,
                    "password": user.password_hash.get_secret_value(),
                },
                sort_keys=True,
            ).encode()
        ).hexdigest()

    def _create(self, subject, role, organization_id, tag, *, demo=False):
        token = secrets.token_urlsafe(32)
        digest = hashlib.sha256(token.encode()).hexdigest()
        expires = now() + timedelta(hours=self.settings.session_hours)
        with self.sessions() as db:
            db.add(
                AuthSession(
                    token_hash=digest,
                    subject=subject,
                    role=role,
                    organization_id=organization_id,
                    credential_tag=tag,
                    demo=demo,
                    expires_at=expires,
                )
            )
            db.commit()
        actor = Actor(role, organization_id, subject, "bearer", digest, expires, demo)
        return {"access_token": token, "token_type": "bearer", "session": session_view(actor)}

    def sign_in(self, username, password, remote):
        if not self.users:
            raise DomainError("login_not_configured", "User sign-in is not configured", 503)
        username = username.strip().casefold()
        attempt_id = hashlib.sha256(f"{username}:{remote}".encode()).hexdigest()
        with self.sessions() as db:
            attempt = db.get(AuthLoginAttempt, attempt_id)
            if (
                attempt
                and attempt.failures >= 5
                and utc(attempt.last_failure) > now() - timedelta(minutes=5)
            ):
                raise DomainError(
                    "login_rate_limited", "Too many failed sign-in attempts; try later", 429
                )
        user = self.users.get(username)
        valid = verify_password(
            password, user.password_hash.get_secret_value() if user else self.dummy_hash
        )
        if not user or not valid:
            with self.sessions() as db:

                def record_failure():
                    return db.execute(
                        update(AuthLoginAttempt)
                        .where(AuthLoginAttempt.id == attempt_id)
                        .values(
                            failures=case(
                                (AuthLoginAttempt.last_failure <= now() - timedelta(minutes=5), 1),
                                else_=AuthLoginAttempt.failures + 1,
                            ),
                            last_failure=now(),
                        )
                    )

                if record_failure().rowcount == 0:
                    try:
                        with db.begin_nested():
                            db.add(AuthLoginAttempt(id=attempt_id, failures=1, last_failure=now()))
                            db.flush()
                    except IntegrityError:
                        record_failure()
                db.commit()
            raise DomainError("invalid_credentials", "Invalid username or password", 401)
        with self.sessions() as db:
            attempt = db.get(AuthLoginAttempt, attempt_id)
            if attempt:
                db.delete(attempt)
                db.commit()
        return self._create(username, user.role, user.organization_id, self._tag(user))

    def demo_sign_in(self, role):
        if not self.settings.demo_auth_enabled:
            raise DomainError("not_found", "Not found", 404)
        org = self.settings.municipality_tin if role == "officer" else self.settings.contractor_tin
        return self._create("demo-" + role, role, org, "demo", demo=True)

    def authenticate(self, token):
        if len(token) > 256:
            raise DomainError("unauthorized", "Invalid bearer token", 401)
        digest = hashlib.sha256(token.encode()).hexdigest()
        with self.sessions() as db:
            session = db.get(AuthSession, digest)
            if not session or session.revoked_at:
                raise DomainError("unauthorized", "Valid bearer session required", 401)
            if utc(session.expires_at) <= now():
                raise DomainError("session_expired", "Session expired; sign in again", 401)
            if session.demo:
                expected = (
                    self.settings.municipality_tin
                    if session.role == "officer"
                    else self.settings.contractor_tin
                )
                valid = (
                    bool(self.settings.demo_auth_enabled) and session.organization_id == expected
                )
            else:
                user = self.users.get(session.subject)
                valid = user and hmac.compare_digest(session.credential_tag, self._tag(user))
            if not valid:
                raise DomainError(
                    "unauthorized", "Session configuration changed; sign in again", 401
                )
            return Actor(
                session.role,
                session.organization_id,
                session.subject,
                "bearer",
                digest,
                utc(session.expires_at),
                session.demo,
            )

    def sign_out(self, actor):
        if actor.authentication != "bearer":
            raise DomainError("bearer_required", "Sign out requires a bearer session", 400)
        with self.sessions() as db:
            session = db.get(AuthSession, actor.token_hash)
            session.revoked_at = now()
            db.commit()
        return {"status": "signed_out"}
