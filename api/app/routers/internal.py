"""Endpoints for the live sync service only."""

import base64
import uuid
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import delete, select

from ..access import role_in
from ..models import Room, Version, now
from ..security import Db, internal_only
from ..services import broadcast

router = APIRouter(
    prefix="/internal/rooms/{room_id}",
    dependencies=[Depends(internal_only)],
    include_in_schema=False,
)

AUTOSAVE_EVERY = timedelta(minutes=10)
AUTOSAVES_KEPT = 50


class Document(BaseModel):
    state: str
    files: dict[str, str]


def find_room(db: Db, room_id: uuid.UUID, lock: bool = False) -> Room:
    room = db.get(Room, room_id, with_for_update=lock)
    if not room:
        raise HTTPException(404, "Room not found")
    return room


@router.get("/document")
def load(room_id: uuid.UUID, db: Db) -> dict:
    room = find_room(db, room_id)
    state = base64.b64encode(room.doc_state).decode() if room.doc_state else None
    return {"state": state, "files": room.files}


@router.put("/document")
def store(room_id: uuid.UUID, body: Document, db: Db) -> dict:
    room = find_room(db, room_id, lock=True)
    # Postgres cannot hold NUL characters in JSON.
    files = {p.replace("\0", ""): text.replace("\0", "") for p, text in body.files.items()}
    room.doc_state = base64.b64decode(body.state)
    autosaved = False
    if files != room.files:
        room.files = files
        room.updated_at = now()
        autosaved = autosave(db, room, files)
    db.commit()
    if autosaved:
        broadcast(room, "versions-changed")
    return {"ok": True}


def autosave(db: Db, room: Room, files: dict[str, str]) -> bool:
    newest = db.scalar(
        select(Version.created_at)
        .where(Version.room_id == room.id)
        .order_by(Version.created_at.desc())
        .limit(1)
    )
    if newest and now() - newest < AUTOSAVE_EVERY:
        return False
    db.add(Version(room_id=room.id, label="Autosave", kind="auto", files=files))
    db.flush()
    expired = (
        select(Version.id)
        .where(Version.room_id == room.id, Version.kind == "auto")
        .order_by(Version.created_at.desc())
        .offset(AUTOSAVES_KEPT)
    )
    db.execute(delete(Version).where(Version.id.in_(expired)))
    return True


@router.get("/access/{user_id}")
def access(room_id: uuid.UUID, user_id: uuid.UUID, db: Db) -> dict:
    return {"role": role_in(db, find_room(db, room_id), user_id)}
