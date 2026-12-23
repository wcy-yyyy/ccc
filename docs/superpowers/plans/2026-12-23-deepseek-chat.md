# DeepSeek 聊天页面 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 从空目录建成一个可用的多用户 DeepSeek 聊天 Web 应用（React 前端 + FastAPI 后端 + MySQL 5.7），支持注册登录、多会话历史、流式回复、Markdown 渲染、模型切换与深度思考，并可用 Docker Compose 一键部署。

**Architecture:** 浏览器（React SPA）通过 JSON + JWT 调用 FastAPI；FastAPI 用 SQLAlchemy 2.0（同步，PyMySQL）读写 MySQL，通过 `openai` 异步 SDK 调 DeepSeek 流式接口，再把上游增量转换成自己的 SSE 事件流回传浏览器。生产形态由 Nginx 托管前端静态文件并把 `/api` 反代到后端容器。

**Tech Stack:** React + TypeScript + Vite + Tailwind CSS + react-router-dom + react-markdown；FastAPI + SQLAlchemy 2.0 + PyMySQL + bcrypt + PyJWT + openai SDK；MySQL 5.7；Docker Compose。

**Spec:** `docs/superpowers/specs/2026-12-23-deepseek-chat-design.md`

## Global Constraints

- 环境：Windows 11；Python 3.13.3；Node 22.22.3 / npm 10.9.8；MySQL 5.7.26（phpstudy，`D:\phpstudy_pro\Extensions\MySQL5.7.26`，端口 3306）
- 建库建表显式 `utf8mb4` / `utf8mb4_unicode_ci`，不用 MySQL 8 专属特性
- DeepSeek Base URL `https://api.deepseek.com`，接口 `POST /chat/completions`；模型只允许 `deepseek-v4-flash`、`deepseek-v4-pro`；思考参数 `thinking: {"type": "enabled" | "disabled"}`（关闭时必须显式传 `disabled`），开启时 `reasoning_effort: "high"`
- 流式事件：`event: reasoning|delta|error|done`，`data: {"content": ...}` / `error {"message": ...}` / `done {"message_id", "chat_id", "title", "usage"}`；数据 JSON 用 `ensure_ascii=False`
- 所有接口统一前缀 `/api`；错误体 `{"detail": "说明"}`；参数校验错误也返回 400（不是 FastAPI 默认 422）
- API Key 只进后端 `.env`；`.env`、`node_modules/`、`dist/`、`__pycache__/`、`.venv/` 不入库
- Git：`main` 冻结，不 checkout/修改/提交/推送；所有开发在从 `dev` 切出的 `feature/*` 分支上，完成后 `--no-ff` 合回 `dev` 并删除该 feature 分支。每个提交信息末尾加 `Co-Authored-By: Claude Code <noreply@anthropic.com>`
- 提交前若 `git config user.name` 为空，先执行 `git config user.name "Lenove"`（仅仓库本地）
- 后端端口 8000，前端开发端口 5173，前端统一请求相对路径 `/api/...`

## Review Focus

1. 纯空白消息（`"   "`）被拒绝为 400 而不是写入数据库 — Task 4 测试
2. 前端 SSE 解析遇到跨网络分块、多字节中文、连续多个事件 — Task 5 `parseSSE` 测试
3. JWT 被篡改或已过期返回 401（不是 500）— Task 2 测试
4. 上游首块只有 role / `content` 为空字符串时不产生空 `delta` 事件 — Task 4 测试
5. 访问不属于当前用户或不存在的会话一律 404（不是 403/500）— Task 3 测试

---

### Task 0: 仓库初始化（dev / main 分支）

**Files:**
- Create: `.gitignore`, `README.md`（占位，Task 9 完善）

**Interfaces:**
- Produces: 本地 Git 仓库；`dev` 分支为当前工作分支；`main` 指向与 `dev` 相同的首个提交后不再操作

- [ ] **Step 1: 创建 `.gitignore`**

```gitignore
# Python
__pycache__/
*.pyc
.venv/
.pytest_cache/

# Node
node_modules/
dist/

# Env
.env
backend/.env
frontend/.env

# IDE / OS
.idea/
.vscode/
.DS_Store
```

- [ ] **Step 2: 创建占位 `README.md`**（一行 `# DeepSeek 聊天页面` 即可）

- [ ] **Step 3: 初始化仓库并提交**

```bash
git init -b dev
git config user.name || git config user.name "Lenove"
git add .gitignore README.md docs/
git commit -m "docs: 项目初始化（设计文档与实施计划）

Co-Authored-By: Claude Code <noreply@anthropic.com>"
git branch main
```

Expected: `git branch` 显示 `* dev` 和 `main`，二者指向同一提交。

---

### Task 1: 后端骨架（feature/backend-scaffold）

**Files:**
- Create: `backend/requirements.txt`, `backend/requirements-dev.txt`, `backend/.env.example`, `backend/app/__init__.py`, `backend/app/routers/__init__.py`, `backend/app/services/__init__.py`, `backend/app/config.py`, `backend/app/database.py`, `backend/app/models.py`, `backend/app/main.py`
- Test: `backend/tests/__init__.py`, `backend/tests/conftest.py`, `backend/tests/test_health.py`

**Interfaces:**
- Produces:
  - `app.config.get_settings() -> Settings`（字段 `database_url: str`, `jwt_secret: str`, `jwt_expire_minutes: int = 10080`, `deepseek_api_key: str`, `deepseek_base_url: str = "https://api.deepseek.com"`, `cors_origins: str = "http://localhost:5173"`）
  - `app.database`: `engine`, `SessionLocal`（`sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)`）, `Base`（DeclarativeBase）, `get_db() -> Generator[Session, None, None]`
  - `app.models`: `User(username, password_hash, created_at)`, `Chat(user_id, title="新对话", created_at, updated_at)`, `Message(chat_id, role, content, reasoning_content, model, created_at)`；`Chat.messages` 按 `Message.id` 排序、`cascade="all, delete-orphan"`；`User.chats` 同理
  - `app.main.app: FastAPI`，含 `GET /api/health -> {"status": "ok"}`、lifespan 内 `Base.metadata.create_all(bind=engine)`、请求校验异常处理器把 `RequestValidationError` 转为 400 `{"detail": "请求参数不合法"}`
  - 模型 id 列用 `BigInteger().with_variant(Integer, "sqlite")`（保证 SQLite 测试可自增）；`content`/`reasoning_content` 用 `Text().with_variant(MEDIUMTEXT(), "mysql")`

- [ ] **Step 1: 切换分支**

```bash
git checkout dev && git checkout -b feature/backend-scaffold
```

- [ ] **Step 2: 写依赖与配置**

`backend/requirements.txt`：`fastapi`、`uvicorn[standard]`、`sqlalchemy>=2.0`、`pymysql`、`pydantic-settings`、`bcrypt`、`PyJWT`、`openai`。
`backend/requirements-dev.txt`：`-r requirements.txt`、`pytest`、`httpx`。
`backend/.env.example` 按设计文档第 9 节写全 6 个变量。

- [ ] **Step 3: 写失败测试**（`tests/test_health.py`）

```python
from fastapi.testclient import TestClient
from sqlalchemy import inspect
from tests.conftest import engine

def test_health_and_tables(monkeypatch):
    from app import main
    monkeypatch.setattr(main, "engine", engine)
    with TestClient(main.app) as c:
        assert c.get("/api/health").status_code == 200
        assert c.get("/api/health").json() == {"status": "ok"}
    assert {"users", "chats", "messages"} <= set(inspect(engine).get_table_names())
```

`tests/conftest.py`：在导入任何 `app.*` 之前 `os.environ.setdefault` 设置 `DATABASE_URL="sqlite+pysqlite:///:memory:"`、`JWT_SECRET="test-secret"`、`DEEPSEEK_API_KEY="test-key"`；创建内存 SQLite engine（`StaticPool`，`connect_args={"check_same_thread": False}`）与 `TestingSessionLocal`；`autouse` fixture 每个测试 `drop_all/create_all`；`client` fixture 构造只挂载路由的独立 `FastAPI()` 并 `dependency_overrides[get_db]`，同时 `monkeypatch.setattr("app.routers.chats.SessionLocal", TestingSessionLocal)`（Task 4 用到，提前写好）。

- [ ] **Step 4: 运行确认失败**：`cd backend && pip install -r requirements-dev.txt && python -m pytest tests/test_health.py -v`（此时 `app.main` 还不存在，导入失败）

- [ ] **Step 5: 实现 config / database / models / main**，按 Interfaces 写。`settings` 通过 `pydantic-settings` 的 `BaseSettings` + `SettingsConfigDict(env_file=".env", extra="ignore")` 读取；`create_engine(get_settings().database_url, pool_pre_ping=True)`。

- [ ] **Step 6: 运行测试通过**：`python -m pytest tests/test_health.py -v` → PASS

- [ ] **Step 7: 提交并合并回 dev**

```bash
git add backend && git commit -m "feat(backend): 项目骨架、配置、数据库模型与健康检查

Co-Authored-By: Claude Code <noreply@anthropic.com>"
git checkout dev && git merge --no-ff feature/backend-scaffold -m "merge: feature/backend-scaffold"
git branch -d feature/backend-scaffold
```

---

### Task 2: 认证（feature/auth）

**Files:**
- Create: `backend/app/security.py`, `backend/app/schemas.py`, `backend/app/routers/auth.py`
- Modify: `backend/app/main.py`（挂载 auth 路由）
- Test: `backend/tests/test_auth.py`

**Interfaces:**
- Produces:
  - `security.hash_password(password: str) -> str`（sha256 预哈希后 bcrypt，规避 72 字节限制）、`verify_password(password: str, password_hash: str) -> bool`
  - `security.create_access_token(user_id: int) -> str`（HS256，`sub=str(user_id)`，`exp` 现在 + `jwt_expire_minutes`）
  - `security.decode_access_token(token: str) -> int`（失败抛 `ValueError`）
  - `security.get_current_user(credentials=Depends(HTTPBearer(auto_error=False)), db=Depends(get_db)) -> User`（缺失/无效/用户不存在 → 401）
  - `schemas.RegisterRequest(username: str 3..30, password: str 6..64)`、`LoginRequest(username: str, password: str)`、`UserOut(id, username)`、`TokenResponse(access_token: str, token_type: str = "bearer", user: UserOut)`
  - 路由：`POST /api/auth/register`（201，重名 409）、`POST /api/auth/login`（200，错误 401）、`GET /api/auth/me`（200）

- [ ] **Step 1: 切分支** `git checkout dev && git checkout -b feature/auth`

- [ ] **Step 2: 写失败测试** `tests/test_auth.py`

```python
import jwt

def test_register_login_me(client, db_session):
    r = client.post("/api/auth/register", json={"username": "alice", "password": "secret123"})
    assert r.status_code == 201
    token = r.json()["access_token"]
    assert r.json()["token_type"] == "bearer"
    from app.models import User
    u = db_session.query(User).filter_by(username="alice").one()
    assert u.password_hash != "secret123"
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {token}"}).json()["username"] == "alice"

def test_duplicate_username_409(client):
    client.post("/api/auth/register", json={"username": "alice", "password": "secret123"})
    assert client.post("/api/auth/register", json={"username": "alice", "password": "secret123"}).status_code == 409

def test_short_password_400(client):
    assert client.post("/api/auth/register", json={"username": "bob", "password": "123"}).status_code == 400

def test_login_wrong_password_401(client):
    client.post("/api/auth/register", json={"username": "alice", "password": "secret123"})
    assert client.post("/api/auth/login", json={"username": "alice", "password": "wrong123"}).status_code == 401

def test_me_requires_valid_token(client):
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/auth/me", headers={"Authorization": "Bearer bad.token.here"}).status_code == 401

def test_expired_token_401(client, db_session):
    from datetime import datetime, timedelta, timezone
    from app.config import get_settings
    from app.models import User
    from app.security import hash_password
    u = User(username="carol", password_hash=hash_password("secret123")); db_session.add(u); db_session.commit()
    expired = jwt.encode({"sub": str(u.id), "exp": datetime.now(timezone.utc) - timedelta(minutes=1)},
                         get_settings().jwt_secret, algorithm="HS256")
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {expired}"}).status_code == 401
```

- [ ] **Step 3: 运行确认失败**：`python -m pytest tests/test_auth.py -v`

- [ ] **Step 4: 实现** `security.py`、`schemas.py`、`routers/auth.py` 并挂到 `app.main.app`（注意 `client` fixture 里的独立 app 也要挂载 auth 路由——在 conftest 中已 `include_router(auth.router)`）。密码哈希：`bcrypt.hashpw(hashlib.sha256(password.encode()).hexdigest().encode(), bcrypt.gensalt()).decode()`，校验用同样预哈希的 `bcrypt.checkpw`。

- [ ] **Step 5: 运行全部后端测试通过**：`python -m pytest -v`

- [ ] **Step 6: 提交并合并回 dev**（提交信息 `feat(auth): 注册、登录、JWT 鉴权`，末尾带 Co-Authored-By 行；`git checkout dev && git merge --no-ff feature/auth` 后 `git branch -d feature/auth`）

---

### Task 3: 会话 CRUD（feature/chats-api）

**Files:**
- Create: `backend/app/routers/chats.py`（先实现 CRUD 部分）
- Modify: `backend/app/main.py`（挂载 chats 路由）
- Test: `backend/tests/test_chats.py`

**Interfaces:**
- Produces:
  - `schemas.ChatCreate(title: str | None = None)`（最长 100）、`ChatUpdate(title: str` 1..100)、`ChatOut(id, title, created_at, updated_at)`、`MessageOut(id, role, content, reasoning_content, model, created_at)`、`ChatDetail(ChatOut + messages: list[MessageOut])`；均 `model_config = ConfigDict(from_attributes=True)`
  - 路由（全部 `Depends(get_current_user)`，只查 `Chat.user_id == user.id`，否则 404）：
    - `GET /api/chats -> list[ChatOut]`（`updated_at` 倒序）
    - `POST /api/chats -> ChatOut`（201，默认标题「新对话」）
    - `GET /api/chats/{chat_id} -> ChatDetail`
    - `PATCH /api/chats/{chat_id}` body `ChatUpdate` → `ChatOut`
    - `DELETE /api/chats/{chat_id}` → 204
  - 内部辅助 `get_owned_chat(chat_id: int, user: User, db: Session) -> Chat`（Task 4 复用，不存在或非本人 `raise HTTPException(404, "会话不存在")`）

- [ ] **Step 1: 切分支** `git checkout dev && git checkout -b feature/chats-api`

- [ ] **Step 2: 写失败测试** `tests/test_chats.py`

```python
def _register(client, name):
    t = client.post("/api/auth/register", json={"username": name, "password": "secret123"}).json()["access_token"]
    return {"Authorization": f"Bearer {t}"}

def test_chat_crud(client):
    h = _register(client, "alice")
    c = client.post("/api/chats", headers=h).json()
    assert c["title"] == "新对话"
    cid = c["id"]
    assert len(client.get("/api/chats", headers=h).json()) == 1
    r = client.patch(f"/api/chats/{cid}", headers=h, json={"title": "新标题"})
    assert r.status_code == 200 and r.json()["title"] == "新标题"
    assert client.get(f"/api/chats/{cid}", headers=h).json()["messages"] == []
    assert client.delete(f"/api/chats/{cid}", headers=h).status_code == 204
    assert client.get(f"/api/chats/{cid}", headers=h).status_code == 404

def test_chat_isolation_404(client):
    ha, hb = _register(client, "alice"), _register(client, "bob")
    cid = client.post("/api/chats", headers=ha).json()["id"]
    assert client.get(f"/api/chats/{cid}", headers=hb).status_code == 404
    assert client.patch(f"/api/chats/{cid}", headers=hb, json={"title": "x"}).status_code == 404
    assert client.delete(f"/api/chats/{cid}", headers=hb).status_code == 404
    assert client.get("/api/chats", headers=hb).json() == []
```

- [ ] **Step 3: 运行确认失败** → **Step 4: 实现** → **Step 5: `python -m pytest -v` 全通过**
- [ ] **Step 6: 提交并合并回 dev**（`feat(chats): 会话增删改查与用户隔离`）

---

### Task 4: 流式对话（feature/chat-stream）

**Files:**
- Create: `backend/app/services/deepseek.py`
- Modify: `backend/app/routers/chats.py`（新增发消息接口）、`backend/app/schemas.py`（`SendMessageRequest`）
- Test: `backend/tests/test_chat_stream.py`

**Interfaces:**
- Produces:
  - `deepseek.StreamDelta(content: str | None, reasoning_content: str | None, usage: dict | None = None)`
  - `deepseek.DeepSeekError(Exception)`
  - `deepseek.build_messages(history: list[tuple[str, str]], content: str) -> list[dict[str, str]]`：跳过 `role == "assistant"` 且 `content == ""` 的历史项；相邻同角色用 `"\n\n"` 合并；最后追加 `{"role": "user", "content": content}`（若与前一条同为 user 则合并）
  - `deepseek.open_stream(messages: list[dict], model: str, thinking: bool) -> AsyncIterator[StreamDelta]`：创建上游流阶段的任何异常包装为 `DeepSeekError`；迭代阶段的异常同样抛 `DeepSeekError`；跳过 `choices` 为空或 `content`/`reasoning_content` 都为空的块；`thinking=True` 传 `extra_body={"thinking": {"type": "enabled"}}, reasoning_effort="high"`，`False` 传 `extra_body={"thinking": {"type": "disabled"}}`
  - `schemas.SendMessageRequest(content: str` 1..20000，validator 拒绝纯空白 `), model: Literal["deepseek-v4-flash", "deepseek-v4-pro"], thinking: bool`
  - `POST /api/chats/{chat_id}/messages` → `StreamingResponse`（`media_type="text/event-stream"`，`Cache-Control: no-cache`，`X-Accel-Buffering: no`）
  - 路由内 `SessionLocal` 必须通过模块属性 `app.routers.chats.SessionLocal` 引用（测试会 monkeypatch）

- [ ] **Step 1: 切分支** `git checkout dev && git checkout -b feature/chat-stream`

- [ ] **Step 2: 写失败测试** `tests/test_chat_stream.py`

```python
import json
import pytest
from app.schemas import SendMessageRequest  # noqa: F401

def _parse_sse(text: str):
    events = []
    for block in text.strip().split("\n\n"):
        ev, data = "message", ""
        for line in block.splitlines():
            if line.startswith("event: "): ev = line[7:]
            if line.startswith("data: "): data = json.loads(line[6:])
        events.append((ev, data))
    return events

def setup_chat(client, h):
    cid = client.post("/api/chats", headers=h).json()["id"]
    return cid

class FakeStream:
    def __init__(self, deltas, fail_after=None):
        self._deltas, self._fail_after, self.closed = deltas, fail_after, False
    async def __aiter__(self):
        from app.services.deepseek import DeepSeekError
        for i, d in enumerate(self._deltas):
            if self._fail_after is not None and i == self._fail_after:
                raise DeepSeekError("upstream broken")
            yield d
    async def aclose(self): self.closed = True

def test_build_messages():
    from app.services.deepseek import build_messages
    msgs = build_messages([("user", "a"), ("assistant", ""), ("assistant", "b"), ("user", "c")], "d")
    assert msgs == [{"role": "user", "content": "a\n\nc"}, {"role": "assistant", "content": "b"}, {"role": "user", "content": "d"}]

def test_stream_happy_path(client, monkeypatch, db_session):
    from app.routers import chats
    from app.services.deepseek import StreamDelta
    h = ...  # register alice
    cid = setup_chat(client, h)
    captured = {}
    async def fake_open(messages, model, thinking):
        captured.update(messages=messages, model=model, thinking=thinking)
        return FakeStream([StreamDelta(None, "想", None), StreamDelta("", None, None),
                           StreamDelta("你好", None, None), StreamDelta(None, None, {"total_tokens": 5})])
    monkeypatch.setattr(chats.deepseek, "open_stream", fake_open)
    r = client.post(f"/api/chats/{cid}/messages", headers=h,
                    json={"content": "这是很长的一句话用来测试自动标题截断", "model": "deepseek-v4-flash", "thinking": True})
    assert r.status_code == 200
    events = _parse_sse(r.text)
    assert [e for e, _ in events] == ["reasoning", "delta", "done"]
    assert events[1][1] == {"content": "你好"}
    done = events[2][1]
    assert done["title"] == "这是很长的一句话用来测试自动标题截"  # 前 20 个字符
    assert captured["model"] == "deepseek-v4-flash" and captured["thinking"] is True
    detail = client.get(f"/api/chats/{cid}", headers=h).json()
    assert [m["role"] for m in detail["messages"]] == ["user", "assistant"]
    assert detail["messages"][1]["reasoning_content"] == "想"

def test_pre_stream_failure_502_and_nothing_saved(client, monkeypatch, db_session):
    from app.routers import chats
    from app.services.deepseek import DeepSeekError
    async def fail_open(*a, **k): raise DeepSeekError("bad key")
    monkeypatch.setattr(chats.deepseek, "open_stream", fail_open)
    h, cid = ...
    r = client.post(f"/api/chats/{cid}/messages", headers=h, json={"content": "hi", "model": "deepseek-v4-flash", "thinking": False})
    assert r.status_code == 502
    assert client.get(f"/api/chats/{cid}", headers=h).json()["messages"] == []

def test_mid_stream_failure_saves_partial(client, monkeypatch):
    from app.routers import chats
    async def fake_open(*a, **k): return FakeStream([StreamDelta("半句", None)], fail_after=1)
    monkeypatch.setattr(chats.deepseek, "open_stream", fake_open)
    h, cid = ...
    r = client.post(f"/api/chats/{cid}/messages", headers=h, json={"content": "hi", "model": "deepseek-v4-pro", "thinking": False})
    events = _parse_sse(r.text)
    assert [e for e, _ in events] == ["delta", "error"]
    msgs = client.get(f"/api/chats/{cid}", headers=h).json()["messages"]
    assert msgs[-1]["role"] == "assistant" and msgs[-1]["content"] == "半句"

def test_validation_400(client, monkeypatch):
    h, cid = ...
    assert client.post(f"/api/chats/{cid}/messages", headers=h, json={"content": "   ", "model": "deepseek-v4-flash", "thinking": False}).status_code == 400
    assert client.post(f"/api/chats/{cid}/messages", headers=h, json={"content": "hi", "model": "deepseek-chat", "thinking": False}).status_code == 400
```

（测试中 `h, cid = ...` 表示复用注册+建会话的辅助函数，实现测试时补全。）

- [ ] **Step 3: 运行确认失败**：`python -m pytest tests/test_chat_stream.py -v`
- [ ] **Step 4: 实现 `services/deepseek.py`**（`AsyncOpenAI(api_key=settings.deepseek_api_key, base_url=settings.deepseek_base_url)`；`await client.chat.completions.create(..., stream=True, ...)`；用 `getattr(delta, "reasoning_content", None)` 读取思考内容；用 `chunk.usage.model_dump()` 取 usage）
- [ ] **Step 5: 实现发消息路由**（严格按设计文档第 7 节流程：open_stream 成功 → 保存 user 消息/自动标题/更新 `updated_at` → `StreamingResponse`；生成器内累积并 yield 事件，`finally` 用 `SessionLocal()` 保存非空 content 或 reasoning 的助手消息并关闭上游流（`await stream.aclose()`）；中途失败 yield `error` 不发 `done`；正常且有消息 id 才 yield `done`；检查 `await request.is_disconnected()` 断开时跳出）
- [ ] **Step 6: 运行全部后端测试通过**：`python -m pytest -v`
- [ ] **Step 7: 提交并合并回 dev**（`feat(chat): DeepSeek 流式对话接口`）

---

### Task 5: 前端骨架（feature/frontend-scaffold）

**Files:**
- Create: `frontend/`（Vite React-TS 模板基础上改造：`package.json`, `vite.config.ts`, `index.html`, `src/main.tsx`, `src/App.tsx`, `src/index.css`）
- Create: `frontend/src/types.ts`, `frontend/src/api/client.ts`, `frontend/src/api/auth.ts`, `frontend/src/api/chats.ts`（流式函数先实现）, `frontend/src/api/sse.ts`, `frontend/src/context/AuthContext.tsx`, `frontend/src/pages/` 占位页（`LoginPage.tsx`、`RegisterPage.tsx`、`ChatPage.tsx` 简单占位，后续任务替换）
- Test: `frontend/src/api/sse.test.ts`, `frontend/src/test/setup.ts`

**Interfaces:**
- Produces:
  - `types.ts`: `User {id, username}`, `Chat {id, title, created_at, updated_at}`, `Message {id, role: "user"|"assistant", content, reasoning_content: string|null, model: string|null, created_at}`, `ChatDetail extends Chat {messages: Message[]}`, `TokenResponse {access_token, token_type, user}`, `SendMessageBody {content, model, thinking}`, `StreamEvent = {type:"reasoning"|"delta", content:string} | {type:"done", message_id:number, chat_id:number, title:string, usage: unknown} | {type:"error", message:string}`
  - `api/client.ts`: `class ApiError extends Error {status: number}`；`getToken()/setToken()/clearToken()`（localStorage key `"token"`）；`apiFetch<T>(path: string, init?: RequestInit): Promise<T>`（自动加 `Authorization: Bearer`；非 2xx 抛 `ApiError(detail, status)`；401 时 `clearToken()` 并 `window.location.href = "/login"`，仍抛出）
  - `api/sse.ts`: `parseSSE(stream: ReadableStream<Uint8Array>, onEvent: (event: string, data: any) => void): Promise<void>`（`TextDecoder` 流式解码，按 `\n\n` 切事件，跨 chunk 拼接；忽略无法 `JSON.parse` 的 data 行而不抛出）
  - `api/chats.ts`: `listChats()`, `createChat(title?)`, `getChat(id)`, `renameChat(id, title)`, `deleteChat(id)`, `sendMessageStream(chatId, body, handlers: {onEvent: (e: StreamEvent) => void}, signal?: AbortSignal): Promise<void>`（POST `/api/chats/${id}/messages`，非 2xx 抛 `ApiError`，2xx 用 `parseSSE` 转发事件）
  - `api/auth.ts`: `register(username, password): Promise<TokenResponse>`, `login(username, password): Promise<TokenResponse>`, `me(): Promise<User>`
  - `AuthContext.tsx`: `AuthProvider`、`useAuth() -> {user: User | null, loading: boolean, login(username, password), register(username, password), logout()}`；挂载时有 token 则调 `me()` 恢复用户，失败则 `clearToken()`

- [ ] **Step 1: 切分支** `git checkout dev && git checkout -b feature/frontend-scaffold`
- [ ] **Step 2: 初始化** 在仓库根目录执行 `npm create vite@latest frontend -- --template react-ts`，进入 `frontend` 安装依赖：`npm install react-router-dom react-markdown remark-gfm rehype-highlight highlight.js` 和 `npm install -D tailwindcss @tailwindcss/vite vitest @testing-library/react @testing-library/jest-dom jsdom`；`vite.config.ts` 加入 `tailwindcss()` 插件、`server.proxy = { "/api": "http://localhost:8000" }`、`test: { environment: "jsdom", setupFiles: "./src/test/setup.ts" }`；`src/index.css` 首行 `@import "tailwindcss";`，删除模板自带样式/示例代码
- [ ] **Step 3: 写失败测试** `src/api/sse.test.ts`：构造分块的 `ReadableStream`，把 `event: delta\ndata: {"content":"你好"}\n\n` 在中文字节中间拆成两块喂入，断言 `onEvent` 收到 `("delta", {content:"你好"})`；再测一次多事件连续到达（reasoning + delta + done）与非法 JSON data 被忽略
- [ ] **Step 4: 运行确认失败**：`npx vitest run`（`parseSSE` 不存在）
- [ ] **Step 5: 实现** `types.ts`、`api/*`、`AuthContext`、路由骨架（`/login`、`/register`、`/chat`、`/chat/:id`，`/` 重定向 `/chat`，`ProtectedRoute` 未登录跳 `/login`），占位页只放标题
- [ ] **Step 6: 测试通过 + 构建通过**：`npx vitest run` 与 `npm run build`
- [ ] **Step 7: 提交并合并回 dev**（`feat(frontend): 前端骨架、API 封装与鉴权上下文`；注意 `node_modules` 已被忽略）

---

### Task 6: 登录/注册页（feature/auth-ui）

**Files:**
- Modify: `frontend/src/pages/LoginPage.tsx`, `frontend/src/pages/RegisterPage.tsx`, `frontend/src/App.tsx`（路由如未完成则补齐）
- Test: `frontend/src/pages/AuthPages.test.tsx`

**Interfaces:**
- Consumes: `useAuth()`、`ApiError`
- Produces: 登录页与注册页：居中卡片、用户名/密码输入、提交按钮（加载中禁用）、错误信息展示（`ApiError.message` 或「操作失败」）、页面间切换链接；提交成功后 `navigate("/chat")`；输入前端校验与后端一致（用户名 3–30，密码 6–64）

- [ ] **Step 1: 切分支** `git checkout dev && git checkout -b feature/auth-ui`
- [ ] **Step 2: 写失败测试**：渲染 `LoginPage`（mock `useAuth`），填写并提交调用 `login`；`login` reject 时显示错误文案
- [ ] **Step 3: 运行确认失败** → **Step 4: 实现两个页面与样式** → **Step 5: `npx vitest run` 与 `npm run build` 通过**
- [ ] **Step 6: 提交并合并回 dev**（`feat(auth-ui): 登录与注册页面`）

---

### Task 7: 聊天界面（feature/chat-ui）

**Files:**
- Create: `frontend/src/components/Sidebar.tsx`, `MessageList.tsx`, `MessageItem.tsx`, `Markdown.tsx`, `Composer.tsx`, `ThinkingBlock.tsx`
- Modify: `frontend/src/pages/ChatPage.tsx`（完整实现）
- Test: `frontend/src/components/MessageItem.test.tsx`, `frontend/src/components/Composer.test.tsx`

**Interfaces:**
- Consumes: `api/chats.ts` 全部函数、`useAuth()`、`parseSSE`（经 `sendMessageStream`）
- Produces（组件 props）:
  - `ThinkingBlock {reasoning: string, streaming: boolean}`：`<details>` 折叠块，标题「深度思考」，流式时 `open`
  - `Markdown {content: string}`：`react-markdown` + `remarkGfm` + `rehypeHighlight`
  - `MessageItem {message: Message}`（流式中的消息用 `content`+`reasoning` 字段构造临时 Message 传入）：user 纯文本；assistant 显示 ThinkingBlock（有 reasoning 时）、Markdown 正文；正文为空且无推理时显示「未生成回答」；正文为空但有推理时显示「已停止 / 未生成回答」
  - `Composer {disabled, streaming, model, thinking, onModelChange, onThinkingChange, onSend, onStop}`：自适应 textarea，Enter 发送（`Shift+Enter` 换行，输入法组词中不触发），流式中显示「停止」
  - `Sidebar {chats, activeId, onNew, onSelect, onRename, onDelete, onLogout}`：新建对话按钮、会话列表、悬停重命名/删除（`window.prompt` / `window.confirm` 即可）、底部用户名与退出
  - `ChatPage`：维护 `chats`、`activeChat`、`messages`、`streaming`、`error`、`model`（默认 `deepseek-v4-flash`）、`thinking`（默认 `false`）；发送流程：`/chat` 无会话时先 `createChat()` 再 `navigate('/chat/' + id)`，乐观追加用户消息与空的助手占位消息，调用 `sendMessageStream`；`delta`/`reasoning` 追加到占位消息，`done` 更新 `message_id` 与侧边栏标题，`error` 显示在消息下；非 2xx 的 `ApiError` 提示错误并把输入内容还原；点击停止 `AbortController.abort()` 保留已生成内容；自动滚动到底部；切换会话时加载 `getChat(id)`；删除当前会话后 `navigate('/chat')` 并清空

- [ ] **Step 1: 切分支** `git checkout dev && git checkout -b feature/chat-ui`
- [ ] **Step 2: 写失败测试**
  - `MessageItem.test.tsx`：assistant 消息含 `reasoning_content` 时出现「深度思考」且正文 Markdown 被渲染（如 `**粗体**` → `<strong>粗体</strong>`）；正文为空且有 reasoning 时出现「未生成回答」或「已停止」文案；user 消息不经 Markdown 渲染
  - `Composer.test.tsx`：按 Enter 触发 `onSend`、按 Shift+Enter 不触发；`streaming=true` 时点击「停止」触发 `onStop`
- [ ] **Step 3: 运行确认失败** → **Step 4: 依次实现六个组件与 ChatPage** → **Step 5: `npx vitest run` 与 `npm run build` 通过**
- [ ] **Step 6: 手动联调**（启动 MySQL、后端、前端，用真实 Key 走查设计文档第 10 节前端清单）
- [ ] **Step 7: 提交并合并回 dev**（`feat(chat-ui): 聊天界面、流式显示与 Markdown 渲染`）

---

### Task 8: Docker 容器化（feature/docker）

**Files:**
- Create: `backend/Dockerfile`, `backend/.dockerignore`, `frontend/Dockerfile`, `frontend/.dockerignore`, `frontend/nginx.conf`, `docker-compose.yml`, 根目录 `.env.example`

**Interfaces:**
- Consumes: 后端启动命令 `uvicorn app.main:app --host 0.0.0.0 --port 8000`；前端 `npm run build` 产物在 `dist/`
- Produces: 按设计文档第 13 节的服务编排（`mysql` 5.7 健康检查 + `mysql_data` 卷 + `--character-set-server=utf8mb4 --collation-server=utf8mb4_unicode_ci`；`backend` 等 mysql healthy；`frontend` 暴露 `80:80`；Nginx `/api/` 反代 `http://backend:8000`，`proxy_buffering off`、`proxy_read_timeout 300s`，`location /` 的 `try_files $uri /index.html`）

- [ ] **Step 1: 切分支** `git checkout dev && git checkout -b feature/docker`
- [ ] **Step 2: 写 Dockerfile、nginx.conf、.dockerignore、docker-compose.yml、根 `.env.example`**（`MYSQL_ROOT_PASSWORD`、`JWT_SECRET`、`DEEPSEEK_API_KEY`；compose 内 `DATABASE_URL=mysql+pymysql://root:${MYSQL_ROOT_PASSWORD}@mysql:3306/deepseek_chat?charset=utf8mb4`；mysql healthcheck 用 `CMD-SHELL` 与 `$$MYSQL_ROOT_PASSWORD` 转义；`frontend` 的 npm 依赖安装用 `npm ci`，需确保 `package-lock.json` 已提交）
- [ ] **Step 3: 验证配置**：`docker compose --env-file .env config` 无误（可临时用占位 `.env`）
- [ ] **Step 4: 构建并启动验证**：复制 `.env.example` 为 `.env` 填入实际值 → `docker compose up -d --build` → `docker compose ps` 三容器健康/运行 → 浏览器访问 `http://localhost` 完成注册登录；`docker compose down && docker compose up -d` 后账号仍在
- [ ] **Step 5: 检查密钥未泄漏**：`docker run --rm --entrypoint sh <frontend镜像> -c 'grep -r DEEPSEEK /usr/share/nginx/html || echo clean'` → 输出 clean
- [ ] **Step 6: 提交并合并回 dev**（`feat(docker): 前后端 Dockerfile 与 Docker Compose 编排`；`.env` 不入库）

---

### Task 9: 文档与收尾（feature/docs）

**Files:**
- Modify: `README.md`
- Test: 无（文档）；运行全量后端 `pytest` 与前端 `npx vitest run` / `npm run build` 确认通过

**Interfaces:**
- Produces: README 包含：项目简介与技术栈、目录结构、环境要求、本地开发启动步骤（启动 phpstudy MySQL → 建库 SQL `CREATE DATABASE deepseek_chat CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;` → `backend` 创建 venv/安装依赖/配置 `.env`/`uvicorn app.main:app --reload` → `frontend` `npm install`/`npm run dev`）、环境变量表（指明 `DEEPSEEK_API_KEY` 在 https://platform.deepseek.com 获取）、运行测试命令、Docker 部署步骤（`docker compose up -d --build` / `down`）、Git 分支规范与远程 `main` 分支保护说明（禁止直接推送和删除、必须通过 PR 从 `dev` 合并）

- [ ] **Step 1: 切分支** `git checkout dev && git checkout -b feature/docs`
- [ ] **Step 2: 编写 README**
- [ ] **Step 3: 跑全量检查**：后端 `python -m pytest -v`；前端 `npx vitest run`、`npm run build`
- [ ] **Step 4: 提交并合并回 dev**（`docs: 补充 README 启动与部署说明`）
- [ ] **Step 5: dev 上做最终里程碑提交**（如有未提交内容）；确认 `git log dev` 完整、`main` 自初始提交后未变化（`git log main --oneline` 只有 1 条）
- [ ] **Step 6（由项目所有者操作）**：添加远程仓库、配置 `main` 分支保护、推送 `dev`、提交 `dev → main` 的 PR
