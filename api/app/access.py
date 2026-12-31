"""Who can do what in a room."""

import uuid
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, HTTPException
from sqlalchemy.orm import Session

from .models import Member, Room, User
from .security import CurrentUser, Db


def role_in(db: Session, room: Room, user_id: uuid.UUID) -> str | None:
    """An explicit membership always wins over the role that a public room gives everyone."""
    member = db.get(Member, (room.id, user_id))
    if member:
        return member.role
    return room.public_role if room.visibility == "public" else None


@dataclass
class RoomAccess:
    room: Room
    user: User
    role: str

    @property
    def can_edit(self) -> bool:
        return self.role in ("owner", "editor")


def any_access(room_id: uuid.UUID, db: Db, user: CurrentUser) -> RoomAccess:
    room = db.get(Room, room_id)
    role = room and role_in(db, room, user.id)
    if not role:
        # Same answer for "missing" and "private", so room ids cannot be probed.
        raise HTTPException(404, "This room does not exist, or you do not have access to it")
    return RoomAccess(room, user, role)


def edit_access(access: Annotated[RoomAccess, Depends(any_access)]) -> RoomAccess:
    if not access.can_edit:
        raise HTTPException(403, "You can view this room but not change it")
    return access


def owner_access(access: Annotated[RoomAccess, Depends(any_access)]) -> RoomAccess:
    if access.role != "owner":
        raise HTTPException(403, "Only the room owner can do that")
    return access


Viewer = Annotated[RoomAccess, Depends(any_access)]
Editor = Annotated[RoomAccess, Depends(edit_access)]
Owner = Annotated[RoomAccess, Depends(owner_access)]
