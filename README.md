# DeepSeek 聊天页面

多用户 DeepSeek 聊天 Web 应用：React 前端 + FastAPI 后端 + MySQL 5.7，支持注册登录、多会话历史、流式回复、Markdown/代码高亮、模型切换与深度思考，并可用 Docker Compose 一键部署。

## 技术栈

- 前端：React 19 + TypeScript + Vite + Tailwind CSS + react-router-dom + react-markdown（remark-gfm / rehype-highlight）
- 后端：FastAPI + SQLAlchemy 2.0 + PyMySQL + bcrypt + PyJWT + openai SDK（兼容 DeepSeek API）
- 数据库：MySQL 5.7（utf8mb4）
- 部署：Docker Compose（mysql + backend + frontend/Nginx）

## 目录结构

```
├── backend/                 # FastAPI 后端
│   ├── app/
│   │   ├── main.py          # 应用入口、CORS、启动建表、400 校验处理
│   │   ├── config.py        # 读取 .env
│   │   ├── database.py      # engine / SessionLocal / Base / get_db
│   │   ├── models.py        # User / Chat / Message
│   │   ├── schemas.py       # Pydantic 模型
│   │   ├── security.py      # bcrypt 密码哈希、JWT
│   │   ├── routers/         # auth.py / chats.py
│   │   └── services/deepseek.py
│   ├── tests/               # pytest
│   ├── Dockerfile
│   └── requirements.txt
├── frontend/                # React 前端
│   ├── src/
│   │   ├── api/             # client / auth / chats / sse
│   │   ├── components/      # Sidebar / MessageList / MessageItem / Composer / Markdown / ThinkingBlock
│   │   ├── context/AuthContext.tsx
│   │   └── pages/           # LoginPage / RegisterPage / ChatPage
│   ├── Dockerfile
│   └── nginx.conf
├── docker-compose.yml
├── .env.example             # Docker 部署用环境变量
└── docs/superpowers/        # 设计文档与实施计划
```

## 环境要求

- Python 3.13、Node 22 / npm、MySQL 5.7（本机 phpstudy 或 Docker）
- DeepSeek API Key（在 <https://platform.deepseek.com> 获取）

## 本地开发

### 1. 准备数据库

启动 MySQL（本机 phpstudy），创建数据库：

```sql
CREATE DATABASE deepseek_chat CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
```

表会在后端启动时自动创建（`Base.metadata.create_all`）。

### 2. 启动后端（端口 8000）

```bash
cd backend
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements-dev.txt   # Windows
cp .env.example .env   # 填入数据库密码、JWT_SECRET、DEEPSEEK_API_KEY
.venv/Scripts/python -m uvicorn app.main:app --reload --port 8000
```

> 建议使用 `backend/.venv`：系统全局环境可能存在与 PyJWT 冲突的同名 `jwt` 包。

### 3. 启动前端（端口 5173）

```bash
cd frontend
npm install
npm run dev
```

浏览器访问 <http://localhost:5173>。Vite 已把 `/api` 代理到 `http://localhost:8000`。

### 环境变量（`backend/.env`）

| 变量 | 说明 |
|------|------|
| `DATABASE_URL` | `mysql+pymysql://root:密码@127.0.0.1:3306/deepseek_chat?charset=utf8mb4` |
| `JWT_SECRET` | JWT 签名密钥，请使用 ≥32 字节随机字符串 |
| `JWT_EXPIRE_MINUTES` | 登录有效期，默认 10080（7 天） |
| `DEEPSEEK_API_KEY` | DeepSeek API Key（只在后端使用） |
| `DEEPSEEK_BASE_URL` | 默认 `https://api.deepseek.com` |
| `CORS_ORIGINS` | 允许的前端来源，默认 `http://localhost:5173` |

模型使用 `deepseek-v4-flash` / `deepseek-v4-pro`；思考模式通过 `thinking` 参数开关。

## 运行测试

```bash
# 后端
cd backend && .venv/Scripts/python -m pytest -v

# 前端
cd frontend && npm test
```

## Docker 部署

需要先启动 Docker Desktop。

```bash
cp .env.example .env   # 填入 MYSQL_ROOT_PASSWORD、JWT_SECRET、DEEPSEEK_API_KEY
docker compose up -d --build
```

浏览器访问 <http://localhost>（对外只暴露前端 Nginx 的 80 端口）。

- `mysql`：MySQL 5.7，数据存于命名卷 `mysql_data`，首次启动自动创建 `deepseek_chat` 库
- `backend`：python:3.13-slim，等 MySQL 健康检查通过后启动
- `frontend`：Node 构建后由 Nginx 托管静态文件，并将 `/api/` 反代到 `backend:8000`（已关闭代理缓冲以支持 SSE）

停止与清理：

```bash
docker compose down        # 停止容器，保留数据卷
docker compose down -v     # 停止并删除数据卷（会清空数据库）
```

## Git 分支规范

| 分支 | 用途 |
|------|------|
| `main` | 稳定分支，**远程受保护**：禁止直接推送、禁止删除，合入只能通过 Pull Request |
| `dev` | 集成分支，各功能完成后合入 |
| `feature/<名称>` | 功能分支，从最新 `dev` 切出，完成后 `--no-ff` 合回 `dev` 并删除 |

开发流程：在 `feature/*` 上开发并测试 → 合回 `dev` → 全部完成后推送 `dev` 到远程仓库 → 提交 `dev → main` 的 Pull Request，由评审者合并。

## API 概览

统一前缀 `/api`，除注册/登录外均需 `Authorization: Bearer <token>`。

- `POST /api/auth/register`、`POST /api/auth/login`、`GET /api/auth/me`
- `GET/POST /api/chats`、`GET/PATCH/DELETE /api/chats/{id}`
- `POST /api/chats/{id}/messages`：SSE 流式回复，事件为 `reasoning` / `delta` / `error` / `done`
- `GET /api/health`
