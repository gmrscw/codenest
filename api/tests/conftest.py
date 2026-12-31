import os

os.environ["DATABASE_URL"] = os.getenv(
    "TEST_DATABASE_URL", "postgresql+psycopg://codenest:codenest@localhost:5432/codenest_test"
)
os.environ["INTERNAL_SECRET"] = "test-secret-that-is-long-enough-123"

import uuid

import pytest
from fastapi.testclient import TestClient

from app import services
from app.db import engine
from app.main import app
from app.models import Base
from app.routers import internal, rooms, workspace
from app.security import limiter


@pytest.fixture(autouse=True)
def database():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    limiter.hits.clear()


@pytest.fixture(autouse=True)
def events(monkeypatch):
    """Stands in for the live sync service and records what it was told."""
    seen = []
    record = lambda room, kind, data=None: seen.append((kind, data))
    for module in (rooms, workspace, internal):
        monkeypatch.setattr(module, "broadcast", record)
    monkeypatch.setattr(rooms, "refresh_access", lambda room: seen.append(("refresh", None)))
    monkeypatch.setattr(workspace, "live_files", lambda room: room.files)
    monkeypatch.setattr(
        workspace, "replace_files", lambda room, files: seen.append(("replace", files))
    )
    return seen


@pytest.fixture
def person():
    def create(name: str) -> TestClient:
        client = TestClient(app)
        response = client.post(
            "/api/auth/register",
            json={"name": name, "email": f"{uuid.uuid4().hex}@example.com", "password": "long enough"},
        )
        assert response.status_code == 201
        client.user = response.json()
        return client

    return create


@pytest.fixture
def sync():
    client = TestClient(app)
    client.headers["Authorization"] = f"Bearer {os.environ['INTERNAL_SECRET']}"
    return client
