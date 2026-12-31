import base64
import io
import uuid
import zipfile
from datetime import timedelta

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from sqlalchemy import update

from app.config import settings
from app.db import SessionLocal
from app.main import app
from app.models import Version, now
from app.routers import workspace
from app.security import run_slots


def new_room(client, **changes) -> dict:
    body = {"name": "Practice", "language": "python", "visibility": "private"} | changes
    response = client.post("/api/rooms", json=body)
    assert response.status_code == 201, response.text
    return response.json()


def store(sync, room, files, state=b"yjs") -> None:
    body = {"state": base64.b64encode(state).decode(), "files": files}
    assert sync.put(f"/internal/rooms/{room['id']}/document", json=body).status_code == 200


def test_account_lifecycle(person):
    client = person("Meera")
    email = client.user["email"]
    assert client.get("/api/auth/me").json()["name"] == "Meera"
    old_cookie = client.cookies["codenest_session"]
    assert client.post("/api/auth/logout").status_code == 204
    # The session is gone on the server, not just in the browser.
    client.cookies.set("codenest_session", old_cookie)
    assert client.get("/api/auth/me").status_code == 401

    login = lambda password: client.post(
        "/api/auth/login", json={"email": email.upper(), "password": password}
    )
    assert login("wrong password").status_code == 401
    assert login("long enough").status_code == 200
    duplicate = {"name": "Other", "email": email, "password": "long enough"}
    assert client.post("/api/auth/register", json=duplicate).status_code == 409


def test_password_guessing_is_slowed_down(person):
    body = {"email": person("Meera").user["email"], "password": "wrong password"}
    client = TestClient(app)
    codes = [client.post("/api/auth/login", json=body).status_code for _ in range(11)]
    assert codes == [401] * 10 + [429]


def test_private_room_is_hidden(person):
    room = new_room(person("Meera"))
    stranger = person("Stranger")
    for path in ("", "/messages", "/versions", "/export"):
        assert stranger.get(f"/api/rooms/{room['id']}{path}").status_code == 404
    assert stranger.post(f"/api/rooms/{room['id']}/ticket").status_code == 404
    assert stranger.get("/api/rooms/public").json() == []
    assert TestClient(app).get(f"/api/rooms/{room['id']}").status_code == 401


def test_invites_and_roles(person, events):
    owner, friend = person("Meera"), person("Jonas")
    room = new_room(owner)
    base = f"/api/rooms/{room['id']}"
    assert friend.post("/api/rooms/join", json={"code": room["invite_code"]}).json()["id"] == room["id"]
    assert friend.post("/api/rooms/join", json={"code": room["invite_code"]}).status_code == 200
    seen = friend.get(base).json()
    assert seen["role"] == "editor" and "invite_code" not in seen
    assert friend.patch(base, json={"name": "Mine now"}).status_code == 403
    assert friend.delete(base).status_code == 403

    member = f"{base}/members/{friend.user['id']}"
    assert owner.patch(member, json={"role": "viewer"}).status_code == 200
    assert ("refresh", None) in events
    assert friend.post(f"{base}/versions", json={}).status_code == 403
    assert friend.post(f"{base}/run", json={"path": "main.py"}).status_code == 403
    assert friend.patch(member, json={"role": "editor"}).status_code == 403

    assert owner.delete(member).status_code == 204
    assert friend.get(base).status_code == 404
    old_code = room["invite_code"]
    owner.post(f"{base}/invite")
    assert friend.post("/api/rooms/join", json={"code": old_code}).status_code == 404
    assert owner.delete(f"{base}/members/{owner.user['id']}").status_code == 409


def test_public_room(person):
    owner, visitor = person("Meera"), person("Visitor")
    room = new_room(owner, name="100% open", visibility="public")
    base = f"/api/rooms/{room['id']}"
    find = lambda text: visitor.get("/api/rooms/public", params={"search": text}).json()
    assert [r["role"] for r in find("100%")] == ["viewer"]
    assert find("1%o") == []
    assert visitor.post(f"{base}/versions", json={}).status_code == 403
    owner.patch(base, json={"public_role": "editor"})
    assert visitor.post(f"{base}/versions", json={}).status_code == 201
    owner.patch(base, json={"visibility": "private"})
    assert visitor.get(base).status_code == 404


def test_versions(person, sync, events):
    owner = person("Meera")
    room = new_room(owner)
    base = f"/api/rooms/{room['id']}/versions"
    store(sync, room, {"main.py": "one"})
    saved = owner.post(base, json={"label": "First"}).json()
    store(sync, room, {"main.py": "two"})
    assert owner.get(f"{base}/{saved['id']}").json()["files"] == {"main.py": "one"}

    owner.post(f"{base}/{saved['id']}/restore")
    assert ("replace", {"main.py": "one"}) in events
    newest = owner.get(base).json()[0]
    assert newest["label"] == "Before restoring “First”"
    assert owner.get(f"{base}/{newest['id']}").json()["files"] == {"main.py": "two"}

    other = new_room(owner)
    assert owner.get(f"/api/rooms/{other['id']}/versions/{saved['id']}").status_code == 404


def test_autosave_is_spaced_out(person, sync):
    owner = person("Meera")
    room = new_room(owner)
    labels = lambda: [v["label"] for v in owner.get(f"/api/rooms/{room['id']}/versions").json()]
    store(sync, room, {"main.py": "one"})
    assert labels() == ["Project created"]
    with SessionLocal() as db:
        db.execute(update(Version).values(created_at=now() - timedelta(minutes=11)))
        db.commit()
    store(sync, room, {"main.py": "two"})
    store(sync, room, {"main.py": "three"})
    assert labels() == ["Autosave", "Project created"]


def test_document_round_trip(person, sync):
    room = new_room(person("Meera"))
    path = f"/internal/rooms/{room['id']}/document"
    first = sync.get(path).json()
    assert first["state"] is None and "main.py" in first["files"]
    store(sync, room, {"a.txt": "nul \0 removed"}, b"\x00\x01")
    loaded = sync.get(path).json()
    assert base64.b64decode(loaded["state"]) == b"\x00\x01"
    assert loaded["files"] == {"a.txt": "nul  removed"}


def test_internal_endpoints_need_the_secret(person):
    client = person("Meera")
    room = new_room(client)
    assert client.get(f"/internal/rooms/{room['id']}/document").status_code == 401
    assert client.get(f"/internal/rooms/{uuid.uuid4()}/document").status_code == 401


def test_chat(person, events):
    owner = person("Meera")
    base = f"/api/rooms/{new_room(owner)['id']}/messages"
    assert owner.post(base, json={"body": "  hello  "}).status_code == 201
    assert [m["body"] for m in owner.get(base).json()] == ["hello"]
    assert events[-1][0] == "message"
    for bad in ("   ", "a\0b", "x" * 2001):
        assert owner.post(base, json={"body": bad}).status_code == 422


def test_run(person, events, monkeypatch):
    owner = person("Meera")
    base = f"/api/rooms/{new_room(owner)['id']}/run"
    monkeypatch.setattr(workspace, "run_code", lambda *args: {"exit_code": 0, "language": args[0]})
    assert owner.post(base, json={"path": "main.py"}).json()["language"] == "python"
    assert [kind for kind, _ in events[-2:]] == ["run-started", "run-finished"]
    assert owner.post(base, json={"path": "gone.py"}).status_code == 404
    assert owner.post(base, json={"path": "notes.md"}).status_code == 422


def test_runs_in_progress_are_capped(person, events, monkeypatch):
    owner, friend = person("Meera"), person("Jonas")
    run = lambda who, room: who.post(f"/api/rooms/{room['id']}/run", json={"path": "main.py"})
    mine, theirs = new_room(owner), new_room(friend)
    owner_id = uuid.UUID(owner.user["id"])
    monkeypatch.setattr(workspace, "run_code", lambda *args: {"exit_code": 0})

    with run_slots.hold(owner_id), run_slots.hold(owner_id):
        assert run(owner, mine).status_code == 429
        assert not events  # The room never hears of a run that did not start.
        assert run(friend, theirs).status_code == 200
        monkeypatch.setattr(settings, "concurrent_runs", 2)
        assert run(friend, theirs).status_code == 503
    assert run(owner, mine).status_code == 200

    def fail(*args):
        raise HTTPException(503, "The code runner is not available")

    monkeypatch.setattr(workspace, "run_code", fail)
    assert [run(owner, mine).status_code for _ in range(3)] == [503] * 3
    assert not run_slots.active  # A failed run gives its place back.


def test_export_cannot_escape_its_folder(person, sync):
    owner = person("Meera")
    room = new_room(owner, name="../My room")
    store(sync, room, {"../../etc/x": "1", "lib/a.py": "2"})
    response = owner.get(f"/api/rooms/{room['id']}/export")
    assert response.headers["content-disposition"] == 'attachment; filename="My-room.zip"'
    names = zipfile.ZipFile(io.BytesIO(response.content)).namelist()
    assert sorted(names) == ["etc/x", "lib/a.py"]


def test_assistant_without_a_key(person):
    owner = person("Meera")
    assert owner.get("/api/config").json()["ai_enabled"] is False
    room = new_room(owner)
    assert owner.post(f"/api/rooms/{room['id']}/ai", json={"question": "hi"}).status_code == 503


@pytest.mark.parametrize("name", ["", "   ", "a\nb", "x" * 81])
def test_bad_room_names(person, name):
    body = {"name": name, "language": "python"}
    assert person("Meera").post("/api/rooms", json=body).status_code == 422
