from datetime import datetime, timedelta, timezone

import jwt


def test_register_login_me(client, db_session):
    r = client.post("/api/auth/register", json={"username": "alice", "password": "secret123"})
    assert r.status_code == 201
    body = r.json()
    assert body["token_type"] == "bearer"
    assert body["user"]["username"] == "alice"
    token = body["access_token"]

    from app.models import User

    u = db_session.query(User).filter_by(username="alice").one()
    assert u.password_hash != "secret123"

    r = client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 200
    assert r.json()["username"] == "alice"

    r = client.post("/api/auth/login", json={"username": "alice", "password": "secret123"})
    assert r.status_code == 200
    assert r.json()["user"]["username"] == "alice"


def test_duplicate_username_409(client):
    client.post("/api/auth/register", json={"username": "alice", "password": "secret123"})
    r = client.post("/api/auth/register", json={"username": "alice", "password": "secret123"})
    assert r.status_code == 409


def test_short_password_400(client):
    r = client.post("/api/auth/register", json={"username": "bob", "password": "123"})
    assert r.status_code == 400


def test_login_wrong_password_401(client):
    client.post("/api/auth/register", json={"username": "alice", "password": "secret123"})
    r = client.post("/api/auth/login", json={"username": "alice", "password": "wrong123"})
    assert r.status_code == 401


def test_me_requires_valid_token(client):
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/auth/me", headers={"Authorization": "Bearer bad.token.here"}).status_code == 401


def test_expired_token_401(client, db_session):
    from app.config import get_settings
    from app.models import User
    from app.security import hash_password

    u = User(username="carol", password_hash=hash_password("secret123"))
    db_session.add(u)
    db_session.commit()
    expired = jwt.encode(
        {"sub": str(u.id), "exp": datetime.now(timezone.utc) - timedelta(minutes=1)},
        get_settings().jwt_secret,
        algorithm="HS256",
    )
    r = client.get("/api/auth/me", headers={"Authorization": f"Bearer {expired}"})
    assert r.status_code == 401
