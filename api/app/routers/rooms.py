import uuid
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, StringConstraints
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import joinedload

from ..access import Owner, Viewer, role_in
from ..languages import STARTERS
from ..models import Member, Room, Version, new_invite_code
from ..security import CurrentUser, Db, sync_ticket
from ..services import broadcast, refresh_access

router = APIRouter(prefix="/api/rooms", tags=["rooms"])

RoomName = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, min_length=1, max_length=80, pattern=r"^[^\x00-\x1f\x7f]+$"
    ),
]
Visibility = Literal["private", "public"]
Role = Literal["editor", "viewer"]


class NewRoom(BaseModel):
    name: RoomName
    language: Literal["python", "javascript", "typescript", "c", "cpp"]
    visibility: Visibility = "private"


class RoomChanges(BaseModel):
    name: RoomName | None = None
    visibility: Visibility | None = None
    public_role: Role | None = None
    invite_role: Role | None = None


class JoinRequest(BaseModel):
    code: str


class RoleChange(BaseModel):
    role: Role


def summary(room: Room, role: str | None = None) -> dict:
    return {
        "id": room.id,
        "name": room.name,
        "language": room.language,
        "visibility": room.visibility,
        "owner": room.owner.name,
        "updated_at": room.updated_at,
        "role": role,
    }


def details(db: Db, room: Room, role: str) -> dict:
    members = db.scalars(
        select(Member)
        .where(Member.room_id == room.id)
        .options(joinedload(Member.user))
        .order_by(Member.joined_at)
    )
    result = summary(room, role) | {
        "public_role": room.public_role,
        "members": [{"id": m.user_id, "name": m.user.name, "role": m.role} for m in members],
    }
    if role == "owner":
        result |= {"invite_code": room.invite_code, "invite_role": room.invite_role}
    return result


@router.get("")
def my_rooms(user: CurrentUser, db: Db) -> list[dict]:
    rows = db.execute(
        select(Room, Member.role)
        .join(Member, Member.room_id == Room.id)
        .where(Member.user_id == user.id)
        .options(joinedload(Room.owner))
        .order_by(Room.updated_at.desc())
    )
    return [summary(room, role) for room, role in rows]


@router.get("/public")
def public_rooms(user: CurrentUser, db: Db, search: str = "") -> list[dict]:
    query = (
        select(Room)
        .where(Room.visibility == "public")
        .options(joinedload(Room.owner))
        .order_by(Room.updated_at.desc())
        .limit(60)
    )
    if text := search.replace("\0", "").strip():
        query = query.where(func.lower(Room.name).contains(text.lower(), autoescape=True))
    return [summary(room, role_in(db, room, user.id)) for room in db.scalars(query)]


@router.post("", status_code=201)
def create_room(body: NewRoom, user: CurrentUser, db: Db) -> dict:
    files = STARTERS[body.language]
    room = Room(**body.model_dump(), owner_id=user.id, files=files)
    db.add(room)
    db.flush()
    db.add(Member(room_id=room.id, user_id=user.id, role="owner"))
    db.add(
        Version(
            room_id=room.id, author_id=user.id, label="Project created", kind="auto", files=files
        )
    )
    db.commit()
    return details(db, room, "owner")


@router.post("/join")
def join_room(body: JoinRequest, user: CurrentUser, db: Db) -> dict:
    room = db.scalar(select(Room).where(Room.invite_code == body.code.replace("\0", "")))
    if not room:
        raise HTTPException(404, "This invite link is no longer valid")
    if not db.get(Member, (room.id, user.id)):
        db.add(Member(room_id=room.id, user_id=user.id, role=room.invite_role))
        try:
            db.commit()
        except IntegrityError:  # The same person joined twice at the same moment.
            db.rollback()
        broadcast(room, "room-changed")
    return {"id": room.id}


@router.get("/{room_id}")
def get_room(access: Viewer, db: Db) -> dict:
    return details(db, access.room, access.role)


@router.patch("/{room_id}")
def update_room(body: RoomChanges, access: Owner, db: Db) -> dict:
    changes = body.model_dump(exclude_none=True)
    for field, value in changes.items():
        setattr(access.room, field, value)
    db.commit()
    if changes.keys() & {"visibility", "public_role"}:
        refresh_access(access.room)
    broadcast(access.room, "room-changed")
    return details(db, access.room, access.role)


@router.delete("/{room_id}", status_code=204)
def delete_room(access: Owner, db: Db) -> None:
    db.delete(access.room)
    db.commit()
    refresh_access(access.room)


@router.post("/{room_id}/invite")
def replace_invite(access: Owner, db: Db) -> dict:
    """Old links stop working; people who already joined stay."""
    access.room.invite_code = new_invite_code()
    db.commit()
    return details(db, access.room, access.role)


@router.patch("/{room_id}/members/{user_id}")
def change_role(user_id: uuid.UUID, body: RoleChange, access: Owner, db: Db) -> dict:
    member = db.get(Member, (access.room.id, user_id))
    if not member or member.role == "owner":
        raise HTTPException(404, "That person's role cannot be changed")
    member.role = body.role
    db.commit()
    refresh_access(access.room)
    broadcast(access.room, "room-changed")
    return details(db, access.room, access.role)


@router.delete("/{room_id}/members/{user_id}", status_code=204)
def remove_member(user_id: uuid.UUID, access: Viewer, db: Db) -> None:
    """Owners can remove anyone else; everyone else can only leave."""
    if access.role != "owner" and user_id != access.user.id:
        raise HTTPException(403, "Only the room owner can do that")
    member = db.get(Member, (access.room.id, user_id))
    if not member:
        raise HTTPException(404, "That person is not a member")
    if member.role == "owner":
        raise HTTPException(409, "The owner cannot leave. Delete the room instead.")
    db.delete(member)
    db.commit()
    refresh_access(access.room)
    broadcast(access.room, "room-changed")


@router.post("/{room_id}/ticket")
def ticket(access: Viewer) -> dict:
    """A one-minute pass for opening the live editing connection."""
    return {"ticket": sync_ticket(access.user, access.room, access.role)}
