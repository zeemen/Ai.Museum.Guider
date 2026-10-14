from __future__ import annotations

from typing import Any

from sqlalchemy import Column, Integer, MetaData, Table, create_engine, event, func, inspect, select
from sqlalchemy.engine import Engine
from sqlalchemy.pool import StaticPool

from .contracts import KnowledgeError
from .migrations.v0001 import metadata
from .migrations.v0002 import NEW_TABLES
from .migrations.v0002 import metadata as latest_metadata

versions = Table("knowledge_schema_version", MetaData(), Column("version", Integer, primary_key=True))


def make_engine(url: str) -> Engine:
    if url.startswith("postgresql://"):
        url = url.replace("postgresql://", "postgresql+psycopg://", 1)
    options: dict[str, Any] = {}
    if url.startswith("sqlite"):
        options = {"connect_args": {"check_same_thread": False}}
        if url in ("sqlite://", "sqlite:///:memory:"):
            options["poolclass"] = StaticPool
    engine = create_engine(url, **options)
    if engine.dialect.name == "sqlite":

        @event.listens_for(engine, "connect")
        def enable_foreign_keys(connection, _):
            connection.execute("PRAGMA foreign_keys=ON")

    return engine


def migrate(engine: Engine) -> None:
    with engine.begin() as connection:
        if engine.dialect.name == "postgresql":
            connection.execute(select(func.pg_advisory_xact_lock(210030)))
        versions.create(connection, checkfirst=True)
        current = connection.scalar(select(versions.c.version))
        if current not in (None, 1, 2):
            raise KnowledgeError("unsupported_schema_version", 409)
        if current is None:
            metadata.create_all(connection)
            connection.execute(versions.insert().values(version=1))
            current = 1
        if current == 1:
            latest_metadata.create_all(connection, tables=NEW_TABLES)
            connection.execute(versions.update().where(versions.c.version == 1).values(version=2))


def rollback_empty(engine: Engine) -> None:
    """Rollback is allowed only on an empty initial schema; never delete curator data."""
    with engine.begin() as connection:
        if not inspect(connection).has_table(versions.name):
            return
        if connection.scalar(select(versions.c.version)) not in (1, 2):
            raise KnowledgeError("unsupported_schema_version", 409)
        current = connection.scalar(select(versions.c.version))
        active_metadata = latest_metadata if current == 2 else metadata
        for table in active_metadata.sorted_tables:
            if connection.scalar(select(func.count()).select_from(table)):
                raise KnowledgeError("rollback_requires_empty_database", 409)
        active_metadata.drop_all(connection)
        versions.drop(connection)


def require_migrated(engine: Engine) -> None:
    if not inspect(engine).has_table(versions.name):
        raise KnowledgeError("migration_required", 503)
    with engine.connect() as connection:
        if connection.scalar(select(versions.c.version)) != 2:
            raise KnowledgeError("unsupported_schema_version", 503)


def rollback_extension_empty(engine: Engine) -> None:
    """Revert v2 only when its new tables are empty; preserve all v1 content."""
    with engine.begin() as connection:
        current = connection.scalar(select(versions.c.version))
        if current != 2:
            raise KnowledgeError("unsupported_schema_version", 409)
        for table in NEW_TABLES:
            if connection.scalar(select(func.count()).select_from(table)):
                raise KnowledgeError("rollback_requires_empty_extension", 409)
        latest_metadata.drop_all(connection, tables=NEW_TABLES)
        connection.execute(versions.update().where(versions.c.version == 2).values(version=1))
