"""Calls to the live sync service and the code runner."""

import logging

import httpx
from fastapi import HTTPException

from .config import settings
from .models import Room

log = logging.getLogger("uvicorn.error")
headers = {"Authorization": f"Bearer {settings.internal_secret}"}
sync = httpx.Client(base_url=settings.sync_url, headers=headers, timeout=15)
runner = httpx.Client(base_url=settings.runner_url, headers=headers, timeout=120)


def live_files(room: Room) -> dict[str, str]:
    """What the room contains right now, including edits not yet saved to the database."""
    try:
        response = sync.get(f"/rooms/{room.id}/files")
        if response.status_code == 200:
            return response.json()
        if response.status_code != 404:
            response.raise_for_status()
    except httpx.HTTPError as error:
        log.error("Could not read live files: %s", error)
        raise HTTPException(503, "The live editing service is not available") from None
    return room.files


def replace_files(room: Room, files: dict[str, str]) -> None:
    try:
        sync.put(f"/rooms/{room.id}/files", json=files).raise_for_status()
    except httpx.HTTPError as error:
        log.error("Could not replace files: %s", error)
        raise HTTPException(503, "The live editing service is not available") from None


def broadcast(room: Room, kind: str, data: dict | None = None) -> None:
    """Tell everyone in the room. Losing one of these is not worth failing a request."""
    try:
        sync.post(f"/rooms/{room.id}/broadcast", json={"type": kind, "data": data})
    except httpx.HTTPError as error:
        log.warning("Could not broadcast %s: %s", kind, error)


def refresh_access(room: Room) -> None:
    """Apply changed permissions to people who are connected at this moment."""
    try:
        sync.post(f"/rooms/{room.id}/refresh-access").raise_for_status()
    except httpx.HTTPError as error:
        log.error("Could not refresh access: %s", error)
        raise HTTPException(
            503, "Saved, but people already in the room keep their old access until they reload"
        ) from None


def run_code(language: str, entry: str, files: dict[str, str], stdin: str) -> dict:
    job = {"language": language, "entry": entry, "files": files, "stdin": stdin}
    try:
        response = runner.post("/run", json=job)
    except httpx.HTTPError as error:
        log.error("Runner unreachable: %s", error)
        raise HTTPException(503, "The code runner is not available") from None
    if response.status_code == 422:
        raise HTTPException(422, "The runner rejected this project. Check the file names.")
    if response.status_code != 200:
        raise HTTPException(503, "The code sandbox is not available")
    return response.json()
