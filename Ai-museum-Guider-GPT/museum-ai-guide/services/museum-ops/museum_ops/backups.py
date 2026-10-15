"""Operator-only backups. Restore always targets a new database or empty directory."""

from __future__ import annotations

import json
import os
import shutil
import sqlite3
import subprocess
import tempfile
from pathlib import Path

from .releases import ID, digest


def backup_sqlite(source: Path, destination: Path) -> dict:
    if not source.is_file() or source.is_symlink() or destination.exists():
        raise ValueError("regular source and new backup directory required")
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix=".backup-", dir=destination.parent))
    try:
        target = temporary / "database.sqlite3"
        with (
            sqlite3.connect(source.resolve().as_uri() + "?mode=ro", uri=True) as reader,
            sqlite3.connect(target) as writer,
        ):
            reader.backup(writer)
            if writer.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise ValueError("database integrity check failed")
        manifest = {
            "schema": "museum-backup/0.1",
            "backend": "sqlite",
            "filename": "database.sqlite3",
            "sha256": digest(target.read_bytes()),
        }
        (temporary / "backup.json").write_text(json.dumps(manifest, indent=2) + "\n")
        target.chmod(0o600)
        os.rename(temporary, destination)
        return manifest
    finally:
        if temporary.exists():
            shutil.rmtree(temporary)


def restore_sqlite(backup: Path, destination: Path) -> dict:
    manifest = json.loads((backup / "backup.json").read_text())
    source = backup / "database.sqlite3"
    data = source.read_bytes()
    if (
        manifest.get("schema") != "museum-backup/0.1"
        or manifest.get("backend") != "sqlite"
        or manifest.get("filename") != "database.sqlite3"
        or source.is_symlink()
        or digest(data) != manifest["sha256"]
        or destination.exists()
        or destination.is_symlink()
    ):
        raise ValueError("invalid backup or nonempty restore target")
    destination.parent.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(prefix=".restore-", dir=destination.parent)
    os.close(fd)
    temporary = Path(name)
    try:
        temporary.write_bytes(data)
        with sqlite3.connect(temporary) as db:
            if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise ValueError("database integrity check failed")
        # Hard-link installation is exclusive even if another process creates the target.
        os.link(temporary, destination)
        return {"restored": True, "backend": "sqlite", "overwrote_existing": False}
    finally:
        temporary.unlink(missing_ok=True)


def postgres_backup(destination: Path) -> dict:
    """Uses operator PG* env, never embeds credentials into argv or reports."""
    if destination.exists() or not ID.fullmatch(os.environ.get("PGDATABASE", "")):
        raise ValueError("new backup directory and simple PGDATABASE name required")
    destination.parent.mkdir(parents=True, exist_ok=True)
    temporary = Path(tempfile.mkdtemp(prefix=".pg-backup-", dir=destination.parent))
    try:
        target = temporary / "database.dump"
        subprocess.run(
            ["pg_dump", "--format=custom", "--no-owner", "--no-privileges", "--file", str(target)],
            check=True,
            timeout=300,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        target.chmod(0o600)
        manifest = {
            "schema": "museum-backup/0.1",
            "backend": "postgresql",
            "filename": "database.dump",
            "sha256": digest(target.read_bytes()),
            "database": os.environ["PGDATABASE"],
        }
        (temporary / "backup.json").write_text(json.dumps(manifest, indent=2) + "\n")
        os.rename(temporary, destination)
        return {"backend": "postgresql", "backup_created": True}
    finally:
        if temporary.exists():
            shutil.rmtree(temporary)


def postgres_restore(backup: Path) -> dict:
    import psycopg

    manifest = json.loads((backup / "backup.json").read_text())
    source = backup / "database.dump"
    database = os.environ["PGDATABASE"]
    data = source.read_bytes()
    if (
        not ID.fullmatch(database)
        or manifest.get("backend") != "postgresql"
        or manifest.get("schema") != "museum-backup/0.1"
        or database == manifest.get("database")
        or source.is_symlink()
        or digest(data) != manifest["sha256"]
    ):
        raise ValueError("valid backup and a different empty PGDATABASE required")
    # Fixed administrative preflight; never executes caller-provided SQL.
    with psycopg.connect("") as connection:
        row = connection.execute(
            "SELECT count(*) FROM information_schema.tables "
            "WHERE table_schema NOT IN ('pg_catalog', 'information_schema')"
        ).fetchone()
        if row is None or row[0]:
            raise ValueError("restore target must be empty")
    with tempfile.TemporaryDirectory(prefix="museum-pg-restore-") as directory:
        snapshot = Path(directory) / "verified.dump"
        snapshot.write_bytes(data)
        subprocess.run(
            [
                "pg_restore",
                "--exit-on-error",
                "--single-transaction",
                "--no-owner",
                "--no-privileges",
                "--dbname",
                database,
                str(snapshot),
            ],
            check=True,
            timeout=300,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
    return {"restored": True, "backend": "postgresql", "same_database_restore": False}
