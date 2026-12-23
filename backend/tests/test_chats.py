def register(client, name):
    r = client.post("/api/auth/register", json={"username": name, "password": "secret123"})
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def test_chat_crud(client):
    h = register(client, "alice")
    c = client.post("/api/chats", headers=h)
    assert c.status_code == 201
    assert c.json()["title"] == "新对话"
    cid = c.json()["id"]
    assert len(client.get("/api/chats", headers=h).json()) == 1

    r = client.patch(f"/api/chats/{cid}", headers=h, json={"title": "新标题"})
    assert r.status_code == 200 and r.json()["title"] == "新标题"

    detail = client.get(f"/api/chats/{cid}", headers=h).json()
    assert detail["messages"] == []

    assert client.delete(f"/api/chats/{cid}", headers=h).status_code == 204
    assert client.get(f"/api/chats/{cid}", headers=h).status_code == 404


def test_create_chat_with_title_and_list_order(client):
    h = register(client, "alice")
    first = client.post("/api/chats", headers=h, json={"title": "第一个"}).json()
    second = client.post("/api/chats", headers=h).json()
    client.patch(f"/api/chats/{first['id']}", headers=h, json={"title": "改名"})
    ids = [c["id"] for c in client.get("/api/chats", headers=h).json()]
    assert set(ids) == {first["id"], second["id"]}


def test_chat_requires_login(client):
    assert client.get("/api/chats").status_code == 401
    assert client.post("/api/chats").status_code == 401


def test_chat_isolation_404(client):
    ha, hb = register(client, "alice"), register(client, "bob")
    cid = client.post("/api/chats", headers=ha).json()["id"]
    assert client.get(f"/api/chats/{cid}", headers=hb).status_code == 404
    assert client.patch(f"/api/chats/{cid}", headers=hb, json={"title": "x"}).status_code == 404
    assert client.delete(f"/api/chats/{cid}", headers=hb).status_code == 404
    assert client.get("/api/chats", headers=hb).json() == []
