from fastapi.testclient import TestClient
from sqlalchemy import inspect

from tests.conftest import engine


def test_health_and_tables(monkeypatch):
    from app import main

    monkeypatch.setattr(main, "engine", engine)
    with TestClient(main.app) as c:
        r = c.get("/api/health")
        assert r.status_code == 200
        assert r.json() == {"status": "ok"}
    assert {"users", "chats", "messages"} <= set(inspect(engine).get_table_names())
