from __future__ import annotations

import io
import json
import sqlite3
import zipfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import httpx
import pytest
from fastapi.testclient import TestClient
from museum_agent.api import TerminalRuntime
from museum_agent.api import create_app as agent_app
from museum_cms.api import create_app as cms_app
from museum_cms.service import Operator
from museum_ops.backups import backup_sqlite, postgres_backup, postgres_restore, restore_sqlite
from museum_ops.monitoring import Watchdog, probe, soak
from museum_ops.releases import activate, deployment_plan, digest, install, package, read_bundle
from museum_tool_gateway.gateway import Principal


@pytest.fixture
def source(tmp_path):
    root = tmp_path / "source"
    (root / "services/demo").mkdir(parents=True)
    (root / "services/demo/main.py").write_text('print("synthetic")\n')
    (root / "config").mkdir()
    (root / "config/private.json").write_text('{"token":"must-not-package"}')
    (root / ".env").write_text("PRIVATE=must-not-package")
    (root / "README.md").write_text("test fixture")
    return root


def bundle(source, tmp_path, release="v1"):
    archive = tmp_path / (release + ".zip")
    result = package(source, archive, release, "a" * 40)
    return archive, result["archive_sha256"]


def test_package_install_activate_and_rollback(source, tmp_path):
    archive, checksum = bundle(source, tmp_path)
    manifest, files = read_bundle(archive, checksum)
    assert "config/private.json" not in files and ".env" not in files
    assert manifest["knowledge_schema"] == 2
    root = tmp_path / "install"
    assert install(archive, checksum, root)["activated"] is False
    activate(root, "v1")
    assert (root / "current").resolve().name == "v1"
    second, sha = bundle(source, tmp_path, "v2")
    install(second, sha, root)
    activate(root, "v2")
    result = activate(root, "v1")
    assert (root / "current").resolve().name == "v1"
    assert not result["containers_restarted"] and not result["database_downgraded"]
    with pytest.raises(ValueError, match="already installed"):
        install(archive, checksum, root)


def test_checksum_tamper_and_installed_tamper(source, tmp_path):
    archive, checksum = bundle(source, tmp_path)
    with pytest.raises(ValueError, match="checksum"):
        install(archive, "0" * 64, tmp_path / "install")
    root = tmp_path / "install"
    install(archive, checksum, root)
    (root / "releases/v1/services/demo/main.py").write_text("tampered")
    with pytest.raises(ValueError, match="changed"):
        activate(root, "v1")
    assert not (root / "current").exists()


@pytest.mark.parametrize("name", ["../escape", "/absolute", "a/../../escape", "a\\escape"])
def test_zip_traversal_rejected(tmp_path, name):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w") as archive:
        archive.writestr(name, "bad")
    path = tmp_path / "bad.zip"
    path.write_bytes(stream.getvalue())
    with pytest.raises(ValueError, match="unsafe"):
        read_bundle(path, digest(stream.getvalue()))


def test_archive_symlink_rejected(tmp_path):
    path = tmp_path / "symlink.zip"
    info = zipfile.ZipInfo("link")
    info.external_attr = 0o120777 << 16
    with zipfile.ZipFile(path, "w") as archive:
        archive.writestr(info, "target")
    with pytest.raises(ValueError, match="unsafe"):
        read_bundle(path, digest(path.read_bytes()))


def test_package_refuses_existing_and_source_symlinks(source, tmp_path):
    archive, _ = bundle(source, tmp_path)
    original = archive.read_bytes()
    with pytest.raises(ValueError):
        package(source, archive, "v1", "a" * 40)
    assert archive.read_bytes() == original
    (source / "services/demo/link.py").symlink_to(source / "README.md")
    with pytest.raises(ValueError, match="symlink"):
        bundle(source, tmp_path, "v2")


def test_activation_refuses_directory_pointer(source, tmp_path):
    archive, checksum = bundle(source, tmp_path)
    root = tmp_path / "install"
    install(archive, checksum, root)
    (root / "current").mkdir()
    with pytest.raises(ValueError, match="not a symlink"):
        activate(root, "v1")


def test_sqlite_backup_wal_restore_and_no_overwrite(tmp_path):
    source = tmp_path / "live.db"
    with sqlite3.connect(source) as db:
        db.execute("PRAGMA journal_mode=WAL")
        db.execute("CREATE TABLE facts(value TEXT)")
        db.execute("INSERT INTO facts VALUES (?)", ("synthetic",))
        db.commit()
        backup_sqlite(source, tmp_path / "backup")
    destination = tmp_path / "restored.db"
    restore_sqlite(tmp_path / "backup", destination)
    with sqlite3.connect(destination) as restored:
        assert restored.execute("SELECT value FROM facts").fetchone()[0] == "synthetic"
    before = destination.read_bytes()
    with pytest.raises(ValueError):
        restore_sqlite(tmp_path / "backup", destination)
    assert destination.read_bytes() == before
    (tmp_path / "backup/database.sqlite3").write_bytes(b"tampered")
    with pytest.raises(ValueError):
        restore_sqlite(tmp_path / "backup", tmp_path / "other.db")
    assert not (tmp_path / "other.db").exists()


def test_backup_missing_source_does_not_create_database(tmp_path):
    with pytest.raises(ValueError):
        backup_sqlite(tmp_path / "missing.db", tmp_path / "backup")
    assert not (tmp_path / "missing.db").exists()


def test_postgres_backup_hides_secrets_and_restore_refuses_same_database(tmp_path):
    def dump(command, **kwargs):
        assert "password" not in " ".join(command)
        Path(command[-1]).write_bytes(b"synthetic-custom-dump")

    with (
        patch.dict("os.environ", {"PGDATABASE": "test_origin", "PGPASSWORD": "password"}),
        patch("subprocess.run", side_effect=dump),
    ):
        postgres_backup(tmp_path / "pg")
        with pytest.raises(ValueError, match="different empty"):
            postgres_restore(tmp_path / "pg")


def test_postgres_restore_refuses_nonempty_target(tmp_path):
    folder = tmp_path / "backup"
    folder.mkdir()
    (folder / "database.dump").write_bytes(b"dump")
    (folder / "backup.json").write_text(
        json.dumps(
            {"schema": "museum-backup/0.1", "backend": "postgresql", "database": "origin", "sha256": digest(b"dump")}
        )
    )
    connection = SimpleNamespace(execute=lambda sql: SimpleNamespace(fetchone=lambda: (1,)))
    with (
        patch.dict("os.environ", {"PGDATABASE": "new_target"}),
        patch("psycopg.connect") as connect,
        patch("subprocess.run") as restore,
    ):
        connect.return_value.__enter__.return_value = connection
        with pytest.raises(ValueError, match="empty"):
            postgres_restore(folder)
        restore.assert_not_called()


@pytest.mark.parametrize(
    "url",
    [
        "http://remote.example/health",
        "http://127.0.0.1/action",
        "https://user:secret@host/health",
        "https://host/health?key=secret",
    ],
)
def test_health_endpoint_boundaries(url):
    with pytest.raises(ValueError):
        probe(url)


@pytest.mark.parametrize(
    "status,payload,healthy",
    [
        (200, {"status": "ok"}, True),
        (200, {"status": "error"}, False),
        (302, {"status": "ok"}, False),
        (503, {"status": "ok"}, False),
    ],
)
def test_health_response_semantics(status, payload, healthy):
    result = probe(
        "http://127.0.0.1/health", transport=httpx.MockTransport(lambda _: httpx.Response(status, json=payload))
    )
    assert result["healthy"] is healthy
    assert result["scope"] == "http-process-liveness"


def test_health_oversized_body_is_unhealthy():
    assert not probe(
        "http://127.0.0.1/health", transport=httpx.MockTransport(lambda _: httpx.Response(200, content=b"X" * 17000))
    )["healthy"]


def test_watchdog_threshold_cooldown_budget_and_reversed_clock():
    guard = Watchdog()
    assert guard.observe(False, 0) == "wait"
    assert guard.observe(False, 1) == "wait"
    assert guard.observe(False, 2) == "restart_admitted"
    assert guard.observe(False, 61) == "wait"
    assert guard.observe(False, 62) == "restart_admitted"
    assert guard.observe(True, 63) == "healthy"
    assert guard.observe(False, 122) == "wait"
    assert guard.observe(False, 123) == "wait"
    assert guard.observe(False, 124) == "restart_admitted"
    assert guard.observe(False, 1000) == "manual_intervention"
    with pytest.raises(ValueError):
        guard.observe(False, 1)


def test_soak_simulated_clock_and_interrupt_are_distinct():
    now = [0.0]

    def sleep(amount):
        now[0] += amount

    report = soak(
        {"agent": "http://127.0.0.1/health"},
        3,
        1,
        check=lambda _: {"healthy": True, "elapsed_ms": 1},
        clock=lambda: now[0],
        sleep=sleep,
    )
    assert report["completed"] and report["elapsed_seconds"] == 3
    assert report["target_seconds"] == 3

    def interrupted(_):
        raise KeyboardInterrupt

    report = soak({"agent": "http://127.0.0.1/health"}, check=interrupted)
    assert not report["completed"] and report["interrupted"]


def test_image_digest_required(tmp_path):
    with pytest.raises(ValueError):
        deployment_plan(tmp_path, "museum:latest")
    assert not deployment_plan(tmp_path, "registry.example/museum@sha256:" + "a" * 64)["executed"]


def test_agent_and_cms_health_are_liveness_without_credentials():
    app = agent_app({"t1": TerminalRuntime("test-key", Principal("terminal:t1", frozenset()), None)})
    with TestClient(app) as client:
        result = client.get("/health")
        assert result.status_code == 200
        assert result.json()["dependency_readiness"] == "unverified"
        assert "test-key" not in result.text
    with TestClient(
        cms_app(SimpleNamespace(devices=SimpleNamespace(ids=[])), {"viewer": Operator("test-cms", "viewer")})
    ) as client:
        assert client.get("/health").json()["scope"] == "process-liveness"
