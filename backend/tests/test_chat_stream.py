import json

import anyio
import pytest


def register(client, name="alice"):
    r = client.post("/api/auth/register", json={"username": name, "password": "secret123"})
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def make_chat(client, headers) -> int:
    return client.post("/api/chats", headers=headers).json()["id"]


def parse_sse(text: str):
    events = []
    for block in text.strip().split("\n\n"):
        if not block.strip():
            continue
        ev, data = "message", None
        for line in block.splitlines():
            if line.startswith("event: "):
                ev = line[7:]
            if line.startswith("data: "):
                data = json.loads(line[6:])
        events.append((ev, data))
    return events


class FakeStream:
    def __init__(self, deltas, fail_after=None):
        self._deltas = deltas
        self._fail_after = fail_after
        self.closed = False

    async def __aiter__(self):
        from app.services.deepseek import DeepSeekError

        for i, d in enumerate(self._deltas):
            yield d
            if self._fail_after == i + 1:
                raise DeepSeekError("upstream broken")

    async def aclose(self):
        self.closed = True


def test_build_messages():
    from app.services.deepseek import build_messages

    msgs = build_messages(
        [("user", "a"), ("assistant", ""), ("assistant", "b"), ("user", "c")], "d"
    )
    assert msgs == [
        {"role": "user", "content": "a"},
        {"role": "assistant", "content": "b"},
        {"role": "user", "content": "c\n\nd"},
    ]


def test_stream_happy_path(client, monkeypatch):
    from app.routers import chats
    from app.services.deepseek import StreamDelta

    h = register(client)
    cid = make_chat(client, h)
    captured = {}

    async def fake_open(messages, model, thinking):
        captured.update(messages=messages, model=model, thinking=thinking)
        return FakeStream(
            [
                StreamDelta(None, "想", None),
                StreamDelta("", None, None),
                StreamDelta("你好", None, None),
                StreamDelta(None, None, {"total_tokens": 5}),
            ]
        )

    monkeypatch.setattr(chats.deepseek, "open_stream", fake_open)
    text = "这是很长的一句话用来测试自动标题截断效果的示例文本"
    r = client.post(
        f"/api/chats/{cid}/messages",
        headers=h,
        json={"content": text, "model": "deepseek-v4-flash", "thinking": True},
    )
    assert r.status_code == 200
    events = parse_sse(r.text)
    assert [e for e, _ in events] == ["reasoning", "delta", "done"]
    assert events[0][1] == {"content": "想"}
    assert events[1][1] == {"content": "你好"}
    done = events[2][1]
    assert done["title"] == text[:20]
    assert done["chat_id"] == cid
    assert done["message_id"] is not None
    assert captured["model"] == "deepseek-v4-flash"
    assert captured["thinking"] is True
    assert captured["messages"][0]["role"] == "system"
    assert "今天是" in captured["messages"][0]["content"]
    assert captured["messages"][1:] == [{"role": "user", "content": text}]

    detail = client.get(f"/api/chats/{cid}", headers=h).json()
    assert [m["role"] for m in detail["messages"]] == ["user", "assistant"]
    assert detail["messages"][1]["content"] == "你好"
    assert detail["messages"][1]["reasoning_content"] == "想"
    assert detail["messages"][1]["model"] == "deepseek-v4-flash"
    assert detail["title"] == text[:20]


def test_pre_stream_failure_502_and_nothing_saved(client, monkeypatch):
    from app.routers import chats
    from app.services.deepseek import DeepSeekError

    async def fail_open(*args, **kwargs):
        raise DeepSeekError("bad key")

    monkeypatch.setattr(chats.deepseek, "open_stream", fail_open)
    h = register(client)
    cid = make_chat(client, h)
    r = client.post(
        f"/api/chats/{cid}/messages",
        headers=h,
        json={"content": "hi", "model": "deepseek-v4-flash", "thinking": False},
    )
    assert r.status_code == 502
    assert r.json()["detail"] == "bad key"
    detail = client.get(f"/api/chats/{cid}", headers=h).json()
    assert detail["messages"] == []
    assert detail["title"] == "新对话"


def test_mid_stream_failure_saves_partial(client, monkeypatch):
    from app.routers import chats
    from app.services.deepseek import StreamDelta

    async def fake_open(*args, **kwargs):
        return FakeStream([StreamDelta("半句", None)], fail_after=1)

    monkeypatch.setattr(chats.deepseek, "open_stream", fake_open)
    h = register(client)
    cid = make_chat(client, h)
    r = client.post(
        f"/api/chats/{cid}/messages",
        headers=h,
        json={"content": "hi", "model": "deepseek-v4-pro", "thinking": False},
    )
    events = parse_sse(r.text)
    assert [e for e, _ in events] == ["delta", "error"]
    msgs = client.get(f"/api/chats/{cid}", headers=h).json()["messages"]
    assert msgs[-1]["role"] == "assistant"
    assert msgs[-1]["content"] == "半句"


def test_reasoning_only_is_saved(client, monkeypatch):
    from app.routers import chats
    from app.services.deepseek import StreamDelta

    async def fake_open(*args, **kwargs):
        return FakeStream([StreamDelta(None, "只有思考", None)])

    monkeypatch.setattr(chats.deepseek, "open_stream", fake_open)
    h = register(client)
    cid = make_chat(client, h)
    r = client.post(
        f"/api/chats/{cid}/messages",
        headers=h,
        json={"content": "hi", "model": "deepseek-v4-flash", "thinking": True},
    )
    assert [e for e, _ in parse_sse(r.text)] == ["reasoning", "done"]
    msgs = client.get(f"/api/chats/{cid}", headers=h).json()["messages"]
    assert msgs[-1]["content"] == ""
    assert msgs[-1]["reasoning_content"] == "只有思考"


def test_validation_400(client, monkeypatch):
    from app.routers import chats

    async def should_not_be_called(*args, **kwargs):
        raise AssertionError("open_stream should not be called")

    monkeypatch.setattr(chats.deepseek, "open_stream", should_not_be_called)
    h = register(client)
    cid = make_chat(client, h)
    r = client.post(
        f"/api/chats/{cid}/messages",
        headers=h,
        json={"content": "   ", "model": "deepseek-v4-flash", "thinking": False},
    )
    assert r.status_code == 400
    r = client.post(
        f"/api/chats/{cid}/messages",
        headers=h,
        json={"content": "hi", "model": "deepseek-chat", "thinking": False},
    )
    assert r.status_code == 400


def test_history_is_merged_for_second_message(client, monkeypatch):
    from app.routers import chats
    from app.services.deepseek import StreamDelta

    calls = []

    async def fake_open(messages, model, thinking):
        calls.append(messages)
        if len(calls) == 1:
            return FakeStream([StreamDelta("回答", None)])
        return FakeStream([StreamDelta("回答2", None)])

    monkeypatch.setattr(chats.deepseek, "open_stream", fake_open)
    h = register(client)
    cid = make_chat(client, h)
    body = {"model": "deepseek-v4-flash", "thinking": False}
    client.post(f"/api/chats/{cid}/messages", headers=h, json={**body, "content": "问1"})
    client.post(f"/api/chats/{cid}/messages", headers=h, json={**body, "content": "问2"})
    assert calls[1][0]["role"] == "system"
    assert calls[1][1:] == [
        {"role": "user", "content": "问1"},
        {"role": "assistant", "content": "回答"},
        {"role": "user", "content": "问2"},
    ]


@pytest.mark.anyio
async def test_client_disconnect_saves_partial(client, monkeypatch):
    from fastapi import FastAPI

    from app.database import get_db
    from app.models import Message
    from app.routers import auth, chats
    from app.services.deepseek import StreamDelta
    from tests.conftest import TestingSessionLocal

    h = register(client)
    cid = make_chat(client, h)
    token = h["Authorization"].split(" ", 1)[1]

    first_delta = anyio.Event()

    class BlockingStream:
        async def __aiter__(self):
            yield StreamDelta("部分内容", None)
            first_delta.set()
            await anyio.Event().wait()

        async def aclose(self):
            pass

    async def fake_open(*args, **kwargs):
        return BlockingStream()

    monkeypatch.setattr(chats.deepseek, "open_stream", fake_open)
    monkeypatch.setattr(chats, "SessionLocal", TestingSessionLocal)

    app2 = FastAPI()
    app2.include_router(auth.router)
    app2.include_router(chats.router)

    def override_get_db():
        with TestingSessionLocal() as s:
            yield s

    app2.dependency_overrides[get_db] = override_get_db

    body = json.dumps(
        {"content": "hi", "model": "deepseek-v4-flash", "thinking": False}
    ).encode()
    body_sent = False

    async def receive():
        nonlocal body_sent
        if not body_sent:
            body_sent = True
            return {"type": "http.request", "body": body, "more_body": False}
        await first_delta.wait()
        await anyio.sleep(0.05)
        return {"type": "http.disconnect"}

    sent = []

    async def send(message):
        sent.append(message)

    path = f"/api/chats/{cid}/messages"
    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": "POST",
        "scheme": "http",
        "path": path,
        "raw_path": path.encode(),
        "query_string": b"",
        "root_path": "",
        "headers": [
            (b"host", b"testserver"),
            (b"content-type", b"application/json"),
            (b"authorization", f"Bearer {token}".encode()),
        ],
        "client": ("testclient", 50000),
        "server": ("testserver", 80),
    }
    with anyio.fail_after(5):
        await app2(scope, receive, send)

    with TestingSessionLocal() as s:
        rows = s.query(Message).filter_by(chat_id=cid).order_by(Message.id).all()
        assert [m.role for m in rows] == ["user", "assistant"]
        assert rows[1].content == "部分内容"


def test_current_date_prompt():
    from datetime import datetime, timedelta, timezone

    from app.services.deepseek import current_date_prompt

    now = datetime(2026, 12, 23, 10, 0, tzinfo=timezone(timedelta(hours=8)))
    assert current_date_prompt(now) == (
        "今天是 2026 年 12 月 23 日，星期三（北京时间）。"
        "回答涉及日期、时间的问题时请以此为准。"
    )
