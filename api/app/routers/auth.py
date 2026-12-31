from typing import Annotated

from fastapi import APIRouter, Cookie, HTTPException, Request, Response
from pydantic import BaseModel, EmailStr, Field, StringConstraints
from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError

from ..config import settings
from ..models import LoginSession, User
from ..security import (
    COOKIE,
    CurrentUser,
    Db,
    digest,
    hasher,
    limiter,
    password_matches,
    start_session,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])

# No control characters: Postgres rejects NUL, and names are drawn next to cursors.
Name = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=40, pattern=r"^[^\x00-\x1f\x7f]+$"
    ),
]


class Credentials(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=200)


class Registration(Credentials):
    name: Name


def public(user: User) -> dict:
    return {"id": user.id, "name": user.name, "email": user.email}


@router.post("/register", status_code=201)
def register(body: Registration, request: Request, response: Response, db: Db) -> dict:
    limiter.check(f"register:{request.client.host}", settings.registrations_per_hour, 3600)
    user = User(
        email=body.email.lower(), name=body.name, password_hash=hasher.hash(body.password)
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        raise HTTPException(409, "An account with this email already exists") from None
    start_session(db, user, response)
    return public(user)


@router.post("/login")
def login(body: Credentials, request: Request, response: Response, db: Db) -> dict:
    email = body.email.lower()
    limiter.check(f"login:{request.client.host}:{email}", 10, 300)
    user = db.scalar(select(User).where(User.email == email))
    if not password_matches(user, body.password):
        raise HTTPException(401, "Email or password is incorrect")
    start_session(db, user, response)
    return public(user)


@router.post("/logout", status_code=204)
def logout(
    response: Response, db: Db, codenest_session: Annotated[str | None, Cookie()] = None
) -> None:
    if codenest_session:
        db.execute(
            delete(LoginSession).where(LoginSession.token_hash == digest(codenest_session))
        )
        db.commit()
    response.delete_cookie(COOKIE)


@router.get("/me")
def me(user: CurrentUser) -> dict:
    return public(user)
