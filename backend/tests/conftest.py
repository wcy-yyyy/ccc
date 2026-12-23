import os

os.environ.setdefault("DATABASE_URL", "sqlite+pysqlite:///:memory:")
os.environ.setdefault("JWT_SECRET", "test-secret-key-at-least-32-bytes-long")
os.environ.setdefault("DEEPSEEK_API_KEY", "test-key")

import pytest  # noqa: E402
from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine  # noqa: E402
from sqlalchemy.orm import sessionmaker  # noqa: E402
from sqlalchemy.pool import StaticPool  # noqa: E402

from app.database import Base, get_db  # noqa: E402
from app import models  # noqa: E402

engine = create_engine(
    "sqlite+pysqlite:///:memory:",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
TestingSessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


@pytest.fixture(scope="session")
def anyio_backend():
    return "asyncio"


@pytest.fixture(autouse=True)
def _reset_db():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    yield
    Base.metadata.drop_all(engine)


@pytest.fixture
def db_session():
    with TestingSessionLocal() as session:
        yield session


@pytest.fixture
def client(monkeypatch):
    from app.routers import auth

    try:
        from app.routers import chats

        monkeypatch.setattr("app.routers.chats.SessionLocal", TestingSessionLocal)
    except ImportError:
        chats = None

    test_app = FastAPI()
    from fastapi.exceptions import RequestValidationError
    from fastapi.responses import JSONResponse

    @test_app.exception_handler(RequestValidationError)
    async def _validation_handler(_, exc):
        return JSONResponse(status_code=400, content={"detail": "请求参数不合法"})

    test_app.include_router(auth.router)
    if chats is not None:
        test_app.include_router(chats.router)

    def override_get_db():
        with TestingSessionLocal() as session:
            yield session

    test_app.dependency_overrides[get_db] = override_get_db
    with TestClient(test_app) as c:
        yield c
