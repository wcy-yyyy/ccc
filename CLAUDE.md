# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目简介

多用户 DeepSeek 聊天 Web 应用：React 19 + TypeScript + Vite + Tailwind 前端，FastAPI + SQLAlchemy 2.0 + PyMySQL 后端，MySQL 5.7（utf8mb4），DeepSeek API（经 `openai` SDK 的 `AsyncOpenAI` 调用）。支持注册登录、会话管理、SSE 流式回复、Markdown/代码高亮、模型切换与深度思考。

设计文档与实施计划位于 `docs/superpowers/specs/` 与 `docs/superpowers/plans/`。

## 常用命令

### 后端（在 `backend/` 下执行）

```bash
# 首次安装（建议用项目内 .venv，系统全局可能存在与 PyJWT 冲突的同名 jwt 包）
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements-dev.txt

# 启动开发服务（端口 8000，读取 backend/.env）
.venv/Scripts/python -m uvicorn app.main:app --reload --port 8000

# 全部测试
.venv/Scripts/python -m pytest -v

# 单个测试文件 / 单个用例
.venv/Scripts/python -m pytest tests/test_chat_stream.py -v
.venv/Scripts/python -m pytest tests/test_auth.py::test_register_login_me -v
```

### 前端（在 `frontend/` 下执行）

```bash
npm install
npm run dev        # Vite 开发服务器 :5173，/api 代理到 http://localhost:8000
npm run build      # tsc -b && vite build
npm run lint       # oxlint
npm test           # vitest run（jsdom 环境）
npm test -- src/api/sse.test.ts          # 单个测试文件
npm test -- -t "测试名称"                 # 按用例名过滤
```

### Docker 部署（在仓库根目录执行）

```bash
cp .env.example .env   # 填 MYSQL_ROOT_PASSWORD、JWT_SECRET、DEEPSEEK_API_KEY
docker compose up -d --build   # 浏览器访问 http://localhost
docker compose down            # 停止（-v 会清空数据库卷）
```

本地开发需先在本机 MySQL（如 phpstudy）创建库：`CREATE DATABASE deepseek_chat CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`。表由后端启动时 `Base.metadata.create_all` 自动创建，**未使用 Alembic 迁移**。

## 环境变量

两套文件用途不同，不要混用：

- `backend/.env`：本地开发用（`DATABASE_URL` 为本地 MySQL 连接串，`CORS_ORIGINS=http://localhost:5173`）。`backend/app/config.py` 用 pydantic-settings 从**当前工作目录**读取 `.env`，因此必须在 `backend/` 下启动 uvicorn。
- 根目录 `.env`：Docker Compose 变量（`MYSQL_ROOT_PASSWORD` 等，compose 自行拼装 `DATABASE_URL`，`CORS_ORIGINS=http://localhost`）。

所有 `.env` 均被 `.gitignore` 忽略，仓库只跟踪 `.env.example`。`DEEPSEEK_API_KEY` 仅在后端使用，绝不能下发到前端。

## 后端架构（`backend/app/`）

- `main.py`：FastAPI 入口；`lifespan` 里 `create_all`；`RequestValidationError` 统一转成 400 `{"detail": "请求参数不合法"}`；CORS 来源从配置按逗号拆分。
- `routers/auth.py`、`routers/chats.py`：全部挂在 `/api` 前缀下。除注册/登录/健康检查外都依赖 `security.get_current_user`。资源归属校验统一走 `chats.get_owned_chat`，不属于当前用户的会话一律返回 404（不泄露存在性）。
- `security.py`：密码先 SHA-256 预哈希再 bcrypt（规避 bcrypt 72 字节截断）；JWT 用 HS256，payload `sub` 为字符串形式的 user id。
- `models.py`：`User` / `Chat` / `Message`。主键用 `BigInteger().with_variant(Integer, "sqlite")`、长文本用 `Text().with_variant(MEDIUMTEXT(), "mysql")`——这是为了让测试能在 SQLite 上跑，新增列时保持同样的 variant 写法。时间戳统一 `utcnow()` 存 naive UTC。
- `services/deepseek.py`：封装流式调用。要点：
  - 模型只能是 `deepseek-v4-flash` / `deepseek-v4-pro`（`schemas.SendMessageRequest` 用 `Literal` 限制；旧的 `deepseek-chat` / `deepseek-reasoner` 已停用）。
  - 思考模式必须显式传 `thinking: {"type": "enabled"|"disabled"}`，不传默认是开启的；开启时附带 `reasoning_effort="high"`。
  - `build_messages` 把连续同角色消息合并；`current_date_prompt()` 在每次请求最前面注入当前北京时间系统提示（模型自身不知道日期）。
  - 上游鉴权失败转成明确的 API Key 提示，其余错误统一 `DeepSeekError`。
- `routers/chats.py` 的 `POST /api/chats/{id}/messages` 是核心流式端点：
  - 先建立上游流，成功后再把用户消息落库并自动以首条用户消息前 20 字命名「新对话」。
  - SSE 事件：`reasoning`（思考增量）、`delta`（正文增量）、`error`、`done`（含 `message_id`、`chat_id`、`title`、`usage`）。
  - 助手消息在 `finally` 中通过独立的同步会话 `_persist_assistant` 落库——即使用户中断/断开（`CancelledError`）也会保存已生成内容；上游流的 `aclose` 放在 `anyio.CancelScope(shield=True)` 中执行。改动这段时注意不要引入 `await` 到落库路径或破坏断连保存语义。
  - `StreamingResponse` 带 `X-Accel-Buffering: no` 以配合 Nginx 关闭缓冲。

## 前端架构（`frontend/src/`）

- 路由（`App.tsx`）：`/login`、`/register`（已登录跳 `/chat`），`/chat`、`/chat/:id`（未登录跳 `/login`），其余重定向到 `/chat`。
- `context/AuthContext.tsx`：token 存 `localStorage` 的 `token` 键；启动时若有 token 调用 `/api/auth/me` 恢复用户，失败则清除。
- `api/client.ts`：`apiFetch` 自动附加 `Bearer` 头、解析 JSON 错误；非登录/注册请求遇到 401 会清 token 并跳转 `/login`。流式接口不走 `apiFetch`，由 `api/chats.ts` 的 `sendMessageStream` 自行处理 fetch 与 401。
- `api/sse.ts`：手写的 SSE 解析器，处理分块、`\r\n` 与 `event:`/`data:` 行，按空行分块派发 `onEvent(event, data)`。
- `pages/ChatPage.tsx` 持有全部聊天状态：消息用负数临时 id 乐观插入，`delta`/`reasoning` 追加到对应助手消息，`done` 时用真实 `message_id` 替换；流式期间禁止切换/新建会话；`pendingNewChatRef` 用于新建会话后跳过重复拉取。模型与思考开关状态在此维护并随每次发送提交。
- `components/`：`Sidebar`、`MessageList`、`MessageItem`、`Composer`、`Markdown`（react-markdown + remark-gfm + rehype-highlight）、`ThinkingBlock`（可折叠推理过程）。
- 前端类型定义集中在 `types.ts`；`sendMessageStream` 的 `StreamEvent` 联合类型与后端 SSE 事件一一对应，改事件协议时两边和 `api/sse.test.ts` 需同步更新。

## 测试结构

- 后端测试不启动真实的 `app.main:app`：`tests/conftest.py` 在导入 app 前用 `setdefault` 注入测试环境变量（`DATABASE_URL=sqlite:///:memory:` 等，`get_settings` 有 `lru_cache`，所以必须早于 app 导入），再手工创建一个仅挂载 auth/chats 路由的 FastAPI 应用并 `dependency_overrides[get_db]`；还会 `monkeypatch` `app.routers.chats.SessionLocal` 指向测试会话工厂，以便流式落库也写进测试库。数据库每个用例重建。
- 流式相关测试在 `tests/test_chat_stream.py`，用 monkeypatch 替换 `deepseek.open_stream` 等上游调用，不会真实请求 DeepSeek。
- 前端测试用 Vitest + Testing Library，`src/test/setup.ts` 引入 jest-dom。

## Git 分支规范

- 远程仓库：`https://github.com/wcy-yyyy/wcyyyyyy`
- `main`（主分支）：稳定可发布版本，远程受保护，禁止直接推送/删除，只能通过 PR 合并。
- `dev`（集成分支）：汇总所有功能开发成果，是新建功能分支的基线。
- `feature/<名称>`（功能分支）：所有开发任务都必须从最新 `dev` 切出，在 feature 分支上开发和测试，完成后 `--no-ff` 合回 `dev` 并删除该分支。提交信息使用 `feat(scope): ...` / `fix(scope): ...` / `docs: ...` 风格。
- 功能开发全部完成后：推送 `dev` 到远程仓库，再提交 `dev → main` 的 Pull Request 合并到主分支。
