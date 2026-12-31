import hashlib
import secrets
import time
import uuid
from collections import Counter, defaultdict, deque
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import timedelta
from threading import Lock
from typing import Annotated

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Cookie, Depends, Header, HTTPException, Response
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .config import settings
from .db import get_db
from .models import LoginSession, Room, User, now

COOKIE = "codenest_session"
hasher = PasswordHasher()
# Checked when an email is unknown, so both cases take the same time.
DUMMY_HASH = hasher.hash(secrets.token_hex())

Db = Annotated[Session, Depends(get_db)]


def password_matches(user: User | None, password: str) -> bool:
    try:
        hasher.verify(user.password_hash if user else DUMMY_HASH, password)
    except VerifyMismatchError:
        return False
    return user is not None


def digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def start_session(db: Session, user: User, response: Response) -> None:
    token = secrets.token_urlsafe(32)
    lifetime = timedelta(days=settings.session_days)
    db.execute(delete(LoginSession).where(LoginSession.expires_at < now()))
    db.add(LoginSession(token_hash=digest(token), user_id=user.id, expires_at=now() + lifetime))
    db.commit()
    response.set_cookie(
        COOKIE,
        token,
        max_age=int(lifetime.total_seconds()),
        httponly=True,
        samesite="lax",
        secure=settings.cookie_secure,
    )


def current_user(db: Db, codenest_session: Annotated[str | None, Cookie()] = None) -> User:
    user = codenest_session and db.scalar(
        select(User)
        .join(LoginSession, LoginSession.user_id == User.id)
        .where(LoginSession.token_hash == digest(codenest_session))
        .where(LoginSession.expires_at > now())
    )
    if not user:
        raise HTTPException(401, "Sign in to continue")
    return user


CurrentUser = Annotated[User, Depends(current_user)]


def internal_only(authorization: Annotated[str, Header()] = "") -> None:
    expected = f"Bearer {settings.internal_secret}"
    if not secrets.compare_digest(authorization.encode(), expected.encode()):
        raise HTTPException(401, "Not authorised")


def sync_ticket(user: User, room: Room, role: str) -> str:
    return jwt.encode(
        {
            "sub": str(user.id),
            "name": user.name,
            "room": str(room.id),
            "role": role,
            "aud": "sync",
            "exp": now() + timedelta(seconds=60),
        },
        settings.internal_secret,
        algorithm="HS256",
    )


class RateLimiter:
    """Sliding window kept in memory, so limits apply per API process."""

    def __init__(self) -> None:
        self.hits: dict[str, deque[float]] = defaultdict(deque)
        self.lock = Lock()

    def check(self, key: str, limit: int, seconds: int) -> None:
        moment = time.monotonic()
        with self.lock:
            if len(self.hits) > 10_000:
                self.hits = defaultdict(
                    deque, {k: v for k, v in self.hits.items() if v and v[-1] > moment - 3600}
                )
            hits = self.hits[key]
            while hits and hits[0] <= moment - seconds:
                hits.popleft()
            if len(hits) >= limit:
                raise HTTPException(429, "Too many requests. Wait a moment and try again.")
            hits.append(moment)


class RunSlots:
    """Caps the runs in progress, so that waiting programs cannot use up the API's threads."""

    def __init__(self) -> None:
        self.active: Counter[uuid.UUID] = Counter()
        self.lock = Lock()

    @contextmanager
    def hold(self, user_id: uuid.UUID) -> Iterator[None]:
        with self.lock:
            if self.active[user_id] >= settings.concurrent_runs_per_user:
                raise HTTPException(429, "Your other programs are still running. Wait for one to end.")
            if self.active.total() >= settings.concurrent_runs:
                raise HTTPException(503, "Too many programs are running. Try again in a moment.")
            self.active[user_id] += 1
        try:
            yield
        finally:
            with self.lock:
                self.active[user_id] -= 1
                if not self.active[user_id]:
                    del self.active[user_id]


limiter = RateLimiter()
run_slots = RunSlots()
