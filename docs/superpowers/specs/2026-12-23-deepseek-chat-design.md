# DeepSeek 聊天页面 — 设计文档

- 日期：2026-12-23
- 状态：待确认

## 1. 背景与目标

从空目录开始，一步做出一个**可用的多用户 DeepSeek 聊天 Web 应用**。

- 前端：React 技术栈
- 后端：FastAPI
- 数据库：MySQL（本机 phpstudy 自带的 MySQL 5.7.26）
- 模型服务：DeepSeek 官方 API（后端代调，API Key 不出后端）

**成功标准（全部满足即完成）：**

1. 新用户可以注册、登录、退出；未登录访问聊天页会被跳回登录页。
2. 登录后可以新建、切换、重命名、删除会话；历史消息从 MySQL 加载，刷新或重新登录后仍在。
3. 发送消息后，助手回复以流式方式逐字显示，支持 Markdown 与代码块高亮。
4. 可以切换模型 `deepseek-v4-flash` / `deepseek-v4-pro`，可以开启/关闭「深度思考」；思考模式下展示可折叠的推理过程。
5. 用户之间数据隔离：A 无法查看、修改、删除 B 的会话（越权请求返回 404）。
6. 生成过程中可以点击「停止」中断；已生成的部分内容仍会保存。
7. 项目开发完成后可**容器化部署**：`docker compose up -d --build` 一键启动 MySQL、后端、前端三个服务，浏览器访问前端入口即可正常注册登录聊天，数据持久化在 Docker 卷中。

## 2. 范围

**非目标（本期不做）：**

- 文件/图片上传、多模态输入
- 联网搜索、工具调用 / Function Calling
- 第三方登录（GitHub、微信等）、找回密码、邮箱验证
- 配额/计费/后台管理
- HTTPS 证书/域名/负载均衡、CI/CD 流水线、Kubernetes 编排（容器化只到本地/单机 `docker compose` 即可）
- 深度移动端适配（页面窄屏下可用即可）

**反目标（出现即视为失败）：**

- DeepSeek API Key 出现在前端代码、浏览器请求或响应里
- 密码明文入库或明文传输
- 前端缓存的 token 泄露后可以绕过用户隔离（后端必须校验资源归属）
- 会话记录只存在浏览器 localStorage，没有落 MySQL

## 3. 约束

- Windows 11；Python 3.13.3；Node 22.22.3 / npm 10.9.8；Docker 可用但本期不用
- MySQL 5.7.26（`D:\phpstudy_pro\Extensions\MySQL5.7.26`），3306 端口当前未启动，需先启动服务
  - 5.7 默认不是完整 utf8mb4：建库建表必须显式指定 `utf8mb4` / `utf8mb4_unicode_ci`；唯一索引字段控制长度（如 `username VARCHAR(50)`）
  - 不用 MySQL 8 专属特性（如 `utf8mb4_0900_ai_ci`、JSON 函数依赖等）
- DeepSeek API（已核对 2026-12 官方文档）：
  - OpenAI 兼容接口，Base URL `https://api.deepseek.com`，聊天接口 `POST /chat/completions`，认证 `Authorization: Bearer <key>`
  - 模型名用 `deepseek-v4-flash`、`deepseek-v4-pro`（旧的 `deepseek-chat` / `deepseek-reasoner` 已于 2026-07-24 停用，不要使用）
  - 流式：`stream: true`，SSE 以 `data: [DONE]` 结束；增量在 `choices[0].delta.content`，思考内容在 `choices[0].delta.reasoning_content`
  - 思考模式：请求体 `"thinking": {"type": "enabled" | "disabled"}`，配合 `reasoning_effort`（`low` / `high` / `max`，默认 `high`）。**不传 `thinking` 时默认是开启思考的**，所以关闭时必须显式传 `disabled`
  - 未携带 `tools` 时，历史轮次的 `reasoning_content` 无需回传，传了也会被忽略
- API Key 由使用者提供，放在 `backend/.env` 的 `DEEPSEEK_API_KEY` 中

## 4. 方案选择

| 决策点 | 备选 | 选定 | 理由 |
|--------|------|------|------|
| 后端 → 前端的流式输出 | A. SSE（`StreamingResponse` + fetch `ReadableStream`）<br>B. WebSocket | **A** | 单向推送正好匹配聊天；实现简单，无需管理双向连接 |
| 数据库访问 | A. SQLAlchemy 2.0 + PyMySQL（同步）<br>B. 异步驱动 aiomysql/asyncmy | **A** | Python 3.13 下最稳；数据库操作放 FastAPI 线程池，不阻塞流式接口 |
| 前端技术栈 | A. Vite + React + TypeScript + Tailwind CSS<br>B. Vite + React + Ant Design | **A** | 聊天界面基本自绘，Tailwind 轻量灵活；纯样式库之外不需要重组件库 |

其他由实现阶段决定的技术点（实现者可直接采用）：

- 密码哈希用 `bcrypt` 库；JWT 用 `PyJWT`（HS256）
- 调用 DeepSeek 用 `openai` 官方 Python SDK 的 `AsyncOpenAI`（设置 `base_url`），流式读取并转发；`thinking` 通过 `extra_body` 传入
- 前端 Markdown 用 `react-markdown` + `remark-gfm` + `rehype-highlight`，路由用 `react-router-dom`
- 后端不引入 Alembic，启动时 `Base.metadata.create_all` 建表；数据库本身需预先创建（README 给出 SQL）

## 5. 总体架构

```
浏览器（React SPA，:5173）
   │  JSON + Authorization: Bearer <JWT>（经 Vite 代理 /api → :8000）
   ▼
FastAPI（:8000）
   ├── SQLAlchemy + PyMySQL ──▶ MySQL 5.7（deepseek_chat 库）
   └── AsyncOpenAI / HTTPS ──▶ https://api.deepseek.com（stream=true）
FastAPI 把上游 SSE 增量转换成自己的 SSE 事件流回传浏览器
```

目录结构：

```
王重阳/
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI 实例、CORS、启动建表、挂载路由
│   │   ├── config.py            # 读取 .env：DATABASE_URL、JWT_SECRET、DEEPSEEK_API_KEY 等
│   │   ├── database.py          # engine / SessionLocal / Base / get_db
│   │   ├── models.py            # User / Chat / Message
│   │   ├── schemas.py           # Pydantic 请求与响应模型
│   │   ├── security.py          # bcrypt 哈希、JWT 签发/校验、get_current_user
│   │   ├── routers/
│   │   │   ├── auth.py          # 注册、登录、当前用户
│   │   │   └── chats.py         # 会话 CRUD + 发送消息（SSE）
│   │   └── services/
│   │       └── deepseek.py      # 调 DeepSeek 流式接口，产出 delta/reasoning/usage
│   ├── requirements.txt
│   ├── Dockerfile               # python:3.13-slim，uvicorn 启动
│   ├── .dockerignore
│   └── .env.example
├── frontend/
│   ├── src/
│   │   ├── api/                 # fetch 封装、auth/chats 接口、SSE 流解析
│   │   ├── context/AuthContext.tsx
│   │   ├── pages/               # LoginPage / RegisterPage / ChatPage
│   │   ├── components/          # Sidebar / MessageList / MessageItem / Markdown / Composer / ThinkingBlock
│   │   ├── types.ts
│   │   ├── App.tsx
│   │   └── main.tsx
│   ├── vite.config.ts           # /api 代理到 http://localhost:8000
│   ├── nginx.conf               # 生产镜像用：托管静态文件 + 反代 /api 到 backend
│   ├── Dockerfile               # node 构建 → nginx 运行（多阶段）
│   └── package.json
├── docker-compose.yml           # mysql + backend + frontend
├── docs/superpowers/specs/2026-12-23-deepseek-chat-design.md
├── docs/superpowers/plans/…     # 计划文档（下一阶段产出）
└── README.md                    # 启动步骤、环境变量、建库 SQL、Docker 部署说明
```

## 6. 数据模型

库：`deepseek_chat`，`CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`。所有表 InnoDB、utf8mb4。

**users**

| 字段 | 类型 | 约束 |
|------|------|------|
| id | BIGINT | PK, AUTO_INCREMENT |
| username | VARCHAR(50) | NOT NULL, UNIQUE |
| password_hash | VARCHAR(255) | NOT NULL |
| created_at | DATETIME | NOT NULL, 默认当前时间 |

**chats**

| 字段 | 类型 | 约束 |
|------|------|------|
| id | BIGINT | PK, AUTO_INCREMENT |
| user_id | BIGINT | NOT NULL, FK → users.id, INDEX, ON DELETE CASCADE |
| title | VARCHAR(100) | NOT NULL, 默认「新对话」 |
| created_at | DATETIME | NOT NULL |
| updated_at | DATETIME | NOT NULL，有新消息时更新 |

**messages**

| 字段 | 类型 | 约束 |
|------|------|------|
| id | BIGINT | PK, AUTO_INCREMENT |
| chat_id | BIGINT | NOT NULL, FK → chats.id, INDEX, ON DELETE CASCADE |
| role | VARCHAR(16) | NOT NULL，取值 `user` / `assistant` |
| content | MEDIUMTEXT | NOT NULL |
| reasoning_content | MEDIUMTEXT | NULL，仅思考模式的助手消息有值 |
| model | VARCHAR(50) | NULL，助手消息记录所用模型 |
| created_at | DATETIME | NOT NULL |

## 7. 接口设计

统一前缀 `/api`。错误响应格式 `{"detail": "说明"}`，状态码：400 参数错误、401 未登录/登录失败、404 资源不存在或不属于当前用户、409 用户名已存在、502 DeepSeek 调用在流开始前失败。除注册和登录外都需要 `Authorization: Bearer <token>`。

**认证**

- `POST /api/auth/register`：`{username, password}`（用户名 3–30 位，密码 6–64 位）→ 201 `{access_token, token_type: "bearer", user: {id, username}}`
- `POST /api/auth/login`：`{username, password}` → 200，同上
- `GET /api/auth/me` → `{id, username}`

JWT：HS256，有效期 7 天，载荷 `sub` 为用户 id。

**会话**（所有查询都限定 `user_id = 当前用户`，不属于当前用户一律 404）

- `GET /api/chats` → 会话列表（不含消息），按 `updated_at` 倒序：`[{id, title, created_at, updated_at}]`
- `POST /api/chats`：`{title?}` → 新建会话，返回会话对象
- `GET /api/chats/{id}` → `{id, title, created_at, updated_at, messages: [{id, role, content, reasoning_content, model, created_at}]}`（消息按时间正序）
- `PATCH /api/chats/{id}`：`{title}` → 修改标题（1–100 字符）
- `DELETE /api/chats/{id}` → 204，级联删除消息

**发送消息（流式）**

`POST /api/chats/{id}/messages`：`{content, model, thinking}`

- `content`：非空字符串
- `model`：只允许 `deepseek-v4-flash` 或 `deepseek-v4-pro`
- `thinking`：布尔值；`true` 时传 `thinking: {type: "enabled"}` + `reasoning_effort: "high"`，`false` 时传 `thinking: {type: "disabled"}`

处理流程与失败约定：

1. 校验会话归属与参数；组装发给 DeepSeek 的消息：取该会话已有历史消息（`role` + `content`，不含 `reasoning_content`），跳过 `content` 为空字符串的助手消息，相邻同角色消息用 `"\n\n"` 合并；再加上本次用户输入，连同 `stream: true`、`thinking` 参数向 DeepSeek 发起流式请求。
2. **流开始前的失败**（Key 无效、限流、网络错误等上游请求阶段报错）：不写入任何消息，直接返回 HTTP 502 `{"detail": "..."}`（JSON，不是 SSE）。
3. 上游流建立成功后才把用户消息写入 `messages`；如果这是该会话的第一条用户消息且标题仍为默认值，用内容前 20 个字符作为标题（超出截断）。然后返回 `StreamingResponse`（`Content-Type: text/event-stream`）。
4. 从上游流中累积助手 `content` 与 `reasoning_content`，同时向下游发 SSE 事件：

```
event: reasoning
data: {"content": "..."}

event: delta
data: {"content": "..."}

event: error
data: {"message": "..."}

event: done
data: {"message_id": 123, "chat_id": 1, "title": "…", "usage": {...}}
```

5. **流中途失败**：发送 `event: error` 后立即结束流，**不再发送 `done`**；同时进入下面的落库逻辑。
6. `finally` 中：只要累积到了非空的 `content` 或 `reasoning_content`（含用户主动停止导致的断开），就把助手消息落库（`content` 允许为空字符串；记录 `reasoning_content`、`model`），更新 `chats.updated_at`。正常完成时随后发送 `done`；若什么都没累积到则不保存助手消息，也不发 `done`。已保存的用户消息始终保留（不因失败回滚），后续重试时按第 1 步的合规则并入历史。
7. 前端中止连接（点击「停止」）时，后端停止读取并关闭上游请求，按第 6 步保存已生成部分。
8. 后端不对同一会话的并发生成做加锁或拒绝；前端在生成中禁用发送即可，多标签页并发属于可接受的已知限制。

## 8. 前端设计

路由：`/login`、`/register`、`/chat`、`/chat/:id`。未登录访问 `/chat*` 跳 `/login`；已登录访问 `/login`、`/register` 跳 `/chat`。token 存 `localStorage`，请求自动带 `Authorization`；任意接口返回 401 时清 token 并跳登录页。

聊天页布局示意：

```
┌──────────────┬─────────────────────────────────────────┐
│ ＋ 新建对话   │  DeepSeek 聊天                           │
│              │  ┌───────────────────────────────────┐  │
│ ▸ 会话一      │  │ 用户：你好                         │  │
│   会话二      │  │ 助手：[深度思考 ▸]                  │  │
│   …          │  │        Markdown 回答……             │  │
│              │  └───────────────────────────────────┘  │
│              │  模型：[v4-flash ▾]  深度思考 [☐]        │
│ 用户名 · 退出 │  ┌───────────────────────────────────┐  │
│              │  │ 输入消息…            Enter 发送     │  │
│              │  │ Shift+Enter 换行            [发送]  │  │
└──────────────┴─────────────────────────────────────────┘
```

交互要点：

- 流式接收：`fetch` POST，读 `response.body` 按 SSE 解析（处理跨 chunk 断开、`event:`/`data:` 多行），增量追加到当前助手消息；有推理内容时先填充在折叠的「深度思考」块里
- 错误处理：响应状态非 2xx（如 502）时把 `detail` 作为错误提示显示，并把输入内容还原到输入框；流中途收到 `event: error` 时在助手消息下方显示错误提示，保留已生成内容。只有推理内容、没有正文的助手消息显示思考块并标注「未生成回答 / 已停止」
- 生成中：输入框禁用发送，显示「停止」按钮，点击 `AbortController.abort()`；中断后保留已生成内容
- 「新建对话」：发第一条消息时如果当前是新对话（`/chat`），先 `POST /api/chats` 拿到 id，再发消息并跳转 `/chat/:id`
- 侧边栏会话项悬停出现「重命名」（弹窗或行内编辑）和「删除」（二次确认）；删除当前会话后回到 `/chat`
- 助手消息用 Markdown 渲染并高亮代码块；用户消息纯文本
- 首次使用、无消息、加载中、出错都有明确的空状态/提示文案

## 9. 配置与环境变量

`backend/.env.example`（真实 `.env` 不入库，加 `.gitignore`）：

```
DATABASE_URL=mysql+pymysql://root:你的密码@127.0.0.1:3306/deepseek_chat?charset=utf8mb4
JWT_SECRET=请换成随机长字符串
JWT_EXPIRE_MINUTES=10080
DEEPSEEK_API_KEY=sk-...
DEEPSEEK_BASE_URL=https://api.deepseek.com
CORS_ORIGINS=http://localhost:5173
```

DeepSeek 相关配置只存在后端；前端不接触任何 API Key。

## 10. 验证方式

- 建库后启动后端，确认启动时自动建表成功（`SHOW TABLES` 看到 users / chats / messages）
- 用 curl 或前端完成：注册 → 登录 → /api/auth/me → 新建会话 → 发消息收到 SSE 增量 → 重新登录后历史仍在
- 用两个账号验证隔离：A 访问 B 的会话 id 返回 404
- 前端手动走查：注册/登录/退出、流式显示、Markdown 与代码高亮、思考模式推理展示、切换模型、停止生成、重命名、删除、刷新保持
- 容器化验证：`docker compose up -d --build` 后三个容器均为运行/健康状态，浏览器通过前端入口完成注册 → 登录 → 聊天；`docker compose down && up -d` 后数据仍在；前端镜像内不含 DeepSeek API Key

## 11. 留给实现者的决定

- 具体视觉风格、颜色、间距、图标；文案措辞
- 非核心的错误提示文案与重试交互
- 会话列表是否分页（本期会话数量少，可先全量返回）
- 是否额外补后端自动化测试（如 pytest 覆盖认证和归属校验）；不影响上述验收

## 12. Git 分支管理

当前目录还不是 Git 仓库，需先 `git init`（默认分支 `main`），并添加 `.gitignore`（排除 `node_modules/`、`dist/`、`__pycache__/`、`.venv/`、`backend/.env`、`.env` 等）。

| 分支 | 用途 |
|------|------|
| `main` | 稳定分支，**冻结**：开发过程中不允许对其修改、提交、推送 |
| `dev` | 集成分支，各功能完成后合入这里 |
| `feature/<名称>` | 功能分支，一律从最新的 `dev` 切出，完成后合回 `dev` |

流程：

1. `git init -b dev`，首个提交（设计文档、计划文档、`.gitignore`、`README.md` 及初始骨架）提交在 `dev` 上；再用该提交创建 `main` 分支指针作为冻结基准。**开发过程中不对 `main` 做 checkout、修改、提交或推送**。
2. 每个功能任务从 `dev` 切出 `feature/<名称>`，完成后合回 `dev`（`--no-ff`），删除该功能分支。
3. 全部功能完成并按第 10 节验证通过后，在 `dev` 上做最终提交，**推送 `dev` 到远程仓库**（`git push -u origin dev`）。
4. 在远程仓库**提交 Pull Request：`dev` → `main`**，由评审者/项目所有者审阅后合并到 `main`。
5. **远程仓库 `main` 分支保护规则**：不允许直接推送、不允许删除，合入 `main` 必须且只能通过 PR（在 GitHub / Gitee 的仓库分支保护设置中配置）。只推送 `dev` / `feature/*`，不推 `main`。
6. 远程仓库地址与托管平台（GitHub / Gitee 等）待项目所有者提供；本地提交署名使用 `git config` 中已有的邮箱。README 中写明分支保护与 PR 流程说明。

功能分支划分（具体任务拆分见计划文档）：`feature/backend-scaffold`（项目初始化、配置、数据库模型与建表）、`feature/auth`（注册/登录/JWT）、`feature/chats-api`（会话 CRUD）、`feature/chat-stream`（DeepSeek 流式对话接口）、`feature/frontend-scaffold`（Vite 初始化、路由、API 封装）、`feature/auth-ui`（登录/注册页）、`feature/chat-ui`（聊天界面、侧边栏、Markdown、思考块、流式显示）、`feature/docker`（前后端 Dockerfile、Nginx 配置、docker-compose）、`feature/docs`（README 与启动/部署说明）。

## 13. Docker 容器化部署

全部功能开发并验证完成后，在独立的 `feature/docker` 分支实现容器化，最终 `docker compose up -d --build` 一键启动整套应用。

**服务编排（`docker-compose.yml`）**

| 服务 | 镜像/构建 | 端口 | 说明 |
|------|-----------|------|------|
| `mysql` | `mysql:5.7`（与开发环境同版本） | 不对外暴露（仅内部网络） | 首次启动自动创建 `deepseek_chat` 库（`utf8mb4`）；数据存命名卷 `mysql_data`；带 `mysqladmin ping` 健康检查 |
| `backend` | `./backend` 构建（`python:3.13-slim`） | 不对外暴露（仅内部网络） | 安装依赖后 `uvicorn app.main:app --host 0.0.0.0 --port 8000`；`depends_on: mysql (condition: service_healthy)`；启动时 `create_all` 建表 |
| `frontend` | `./frontend` 多阶段构建（`node:22-alpine` 构建 → `nginx:alpine` 运行） | `80:80`（对外入口） | Nginx 托管 `dist` 静态文件，`/api/` 反代到 `http://backend:8000`，支持 SSE（关闭代理缓冲 `proxy_buffering off`、延长 `proxy_read_timeout`） |

**环境变量**：通过根目录 `.env`（不提交，提供 `.env.example`）注入 compose，至少包含 `MYSQL_ROOT_PASSWORD`、`JWT_SECRET`、`DEEPSEEK_API_KEY`；`DATABASE_URL` 在 compose 中指向 `mysql` 服务。API Key 只进入 `backend` 容器，前端构建产物和 `frontend` 容器中不得出现。

**要点**：

- 前端请求统一走相对路径 `/api/...`：开发时由 Vite 代理，部署时由 Nginx 反代，前端代码无需区分环境
- `backend/.dockerignore`、`frontend/.dockerignore` 排除 `.venv`、`__pycache__`、`node_modules`、`.env` 等，避免密钥或本地依赖进入镜像
- 前端 SPA 路由回退（`try_files $uri /index.html`），刷新 `/chat/:id` 不 404
- compose 中 `backend` 重启策略 `restart: unless-stopped`（可选），数据库数据只通过命名卷持久化
