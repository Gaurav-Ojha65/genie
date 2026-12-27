"""Async SQLAlchemy 2.0 database engine, session factory, and Base."""

from collections.abc import AsyncGenerator

from sqlalchemy import event, inspect, text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase

from app.config import settings


class Base(DeclarativeBase):
    """Declarative base for all ORM models."""


def build_async_engine(database_url: str) -> AsyncEngine:
    """Create an async SQLAlchemy engine configured for PostgreSQL or SQLite."""
    is_sqlite = database_url.startswith("sqlite")
    kwargs: dict = {"echo": False, "future": True}
    if not is_sqlite:
        kwargs["pool_pre_ping"] = True

    new_engine = create_async_engine(database_url, **kwargs)

    if is_sqlite:
        @event.listens_for(new_engine.sync_engine, "connect")
        def _enable_sqlite_foreign_keys(dbapi_connection, _connection_record) -> None:
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA foreign_keys=ON")
            cursor.close()

    return new_engine


engine = build_async_engine(settings.database_url)
AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False,
)


def _ensure_order_confirmation_stage_column(sync_conn) -> None:
    """Idempotently add confirmation_stage on existing SQLite/PostgreSQL order_confirmations tables."""
    inspector = inspect(sync_conn)
    if not inspector.has_table("order_confirmations"):
        return
    existing_cols = {col["name"] for col in inspector.get_columns("order_confirmations")}
    if "confirmation_stage" not in existing_cols:
        sync_conn.execute(
            text(
                "ALTER TABLE order_confirmations "
                "ADD COLUMN confirmation_stage INTEGER NOT NULL DEFAULT 1"
            )
        )


async def init_db(target_engine: AsyncEngine | None = None) -> None:
    """Create all tables defined on Base.metadata and apply idempotent column migrations."""
    from app import models  # noqa: F401 - ensure all models are registered

    eng = target_engine or engine
    async with eng.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        await conn.run_sync(_ensure_order_confirmation_stage_column)


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """FastAPI dependency that yields an async DB session."""
    async with AsyncSessionLocal() as session:
        yield session
