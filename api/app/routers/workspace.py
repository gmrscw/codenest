"""Everything that happens inside an open room: chat, versions, running and exporting."""

import io
import re
import uuid
import zipfile
from pathlib import PurePosixPath
from typing import Annotated

from fastapi import APIRouter, HTTPException, Response
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import select
from sqlalchemy.orm import joinedload

from ..access import Editor, Viewer
from ..config import settings
from ..languages import language_of
from ..models import Message, Version
from ..security import Db, limiter, run_slots
from ..services import broadcast, live_files, replace_files, run_code

router = APIRouter(prefix="/api/rooms/{room_id}", tags=["workspace"])

NO_NUL = r"^[^\x00]*$"


class NewMessage(BaseModel):
    body: Annotated[
        str,
        StringConstraints(
            strip_whitespace=True, min_length=1, max_length=2000, pattern=NO_NUL
        ),
    ]


class NewVersion(BaseModel):
    label: Annotated[
        str, StringConstraints(strip_whitespace=True, max_length=100, pattern=NO_NUL)
    ] = ""


class RunRequest(BaseModel):
    path: str
    stdin: str = Field("", max_length=100_000)


def message_view(message: Message) -> dict:
    return {
        "id": message.id,
        "user_id": message.user_id,
        "name": message.user.name,
        "body": message.body,
        "created_at": message.created_at,
    }


def version_view(version: Version) -> dict:
    return {
        "id": version.id,
        "label": version.label,
        "kind": version.kind,
        "author": version.author.name if version.author else None,
        "created_at": version.created_at,
    }


def find_version(db: Db, room_id: uuid.UUID, version_id: uuid.UUID) -> Version:
    version = db.get(Version, version_id)
    if not version or version.room_id != room_id:
        raise HTTPException(404, "This version no longer exists")
    return version


@router.get("/messages")
def list_messages(access: Viewer, db: Db) -> list[dict]:
    latest = db.scalars(
        select(Message)
        .where(Message.room_id == access.room.id)
        .options(joinedload(Message.user))
        .order_by(Message.created_at.desc())
        .limit(200)
    ).all()
    return [message_view(message) for message in reversed(latest)]


@router.post("/messages", status_code=201)
def send_message(body: NewMessage, access: Viewer, db: Db) -> dict:
    limiter.check(f"chat:{access.user.id}", 30, 60)
    message = Message(room_id=access.room.id, user=access.user, body=body.body)
    db.add(message)
    db.commit()
    view = message_view(message)
    broadcast(
        access.room,
        "message",
        view
        | {
            "id": str(message.id),
            "user_id": str(message.user_id),
            "created_at": message.created_at.isoformat(),
        },
    )
    return view


@router.get("/versions")
def list_versions(access: Viewer, db: Db) -> list[dict]:
    versions = db.scalars(
        select(Version)
        .where(Version.room_id == access.room.id)
        .options(joinedload(Version.author))
        .order_by(Version.created_at.desc())
        .limit(200)
    )
    return [version_view(version) for version in versions]


@router.post("/versions", status_code=201)
def save_version(body: NewVersion, access: Editor, db: Db) -> dict:
    limiter.check(f"version:{access.user.id}", 20, 60)
    version = Version(
        room_id=access.room.id,
        author=access.user,
        label=body.label or "Saved version",
        kind="manual",
        files=live_files(access.room),
    )
    db.add(version)
    db.commit()
    broadcast(access.room, "versions-changed")
    return version_view(version)


@router.get("/versions/{version_id}")
def get_version(version_id: uuid.UUID, access: Viewer, db: Db) -> dict:
    version = find_version(db, access.room.id, version_id)
    return version_view(version) | {"files": version.files}


@router.post("/versions/{version_id}/restore")
def restore_version(version_id: uuid.UUID, access: Editor, db: Db) -> dict:
    version = find_version(db, access.room.id, version_id)
    files = version.files
    # Keep what is there now, so that a restore can itself be undone.
    backup = Version(
        room_id=access.room.id,
        author=access.user,
        label=f"Before restoring “{version.label}”"[:120],
        kind="auto",
        files=live_files(access.room),
    )
    db.add(backup)
    # Commit first: the sync service writes to the same room while handling this call.
    db.commit()
    replace_files(access.room, files)
    broadcast(access.room, "versions-changed")
    return version_view(backup)


@router.post("/run")
def run(body: RunRequest, access: Editor, db: Db) -> dict:
    language = language_of(body.path)
    if not language:
        raise HTTPException(422, "Codenest can run Python, JavaScript, TypeScript, C and C++ files")
    limiter.check(f"run:{access.user.id}", settings.runs_per_minute, 60)
    room, user = access.room, access.user
    files = live_files(room)
    if body.path not in files:
        raise HTTPException(404, "This file is not in the project any more")
    db.close()  # Runs take seconds; do not hold a database connection meanwhile.
    with run_slots.hold(user.id):
        broadcast(room, "run-started", {"by": user.name, "path": body.path})
        try:
            result = run_code(language, body.path, files, body.stdin)
        except HTTPException as error:
            failure = {"by": user.name, "path": body.path, "error": error.detail}
            broadcast(room, "run-failed", failure)
            raise
    result |= {"by": user.name, "path": body.path}
    broadcast(room, "run-finished", result)
    return result


@router.get("/export")
def export(access: Viewer) -> Response:
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for path, text in live_files(access.room).items():
            parts = [part for part in PurePosixPath(path).parts if part not in ("/", "..")]
            if parts:
                archive.writestr("/".join(parts), text)
    name = re.sub(r"[^A-Za-z0-9._-]+", "-", access.room.name).strip("-.") or "project"
    return Response(
        buffer.getvalue(),
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{name}.zip"'},
    )
