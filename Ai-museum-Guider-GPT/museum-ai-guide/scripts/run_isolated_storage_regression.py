"""Real native storage exercise in disposable clusters; never targets configured application stores."""

from __future__ import annotations

import argparse
import base64
import io
import json
import os
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import quote

import psycopg
import redis
from docx import Document
from sqlalchemy.engine import URL

ROOT = Path(__file__).resolve().parents[1]
for name in ("museum-knowledge", "museum-tool-gateway"):
    sys.path.insert(0, str(ROOT / "services" / name))
from museum_knowledge.database import make_engine, migrate
from museum_knowledge.gateway import KnowledgeGateway
from museum_tool_gateway.exhibition import ExhibitionGateway, SQLCatalogueStore
from museum_tool_gateway.exhibition import migrate as migrate_exhibition
from museum_tool_gateway.gateway import Principal, ToolError


class StorageExerciseError(Exception):
    pass


def fresh_port() -> int:
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def stop(process: subprocess.Popen) -> None:
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=8)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait(timeout=3)


def child_environment() -> dict[str, str]:
    # Do not inherit PGHOSTADDR/PGSERVICE/PGOPTIONS that might redirect native tools.
    return {k: v for k, v in os.environ.items() if not k.startswith("PG")}


@contextmanager
def native_postgres(bin_dir: Path, directory: Path):
    password, port, user = secrets.token_urlsafe(24), fresh_port(), "museum_native"
    env = child_environment()
    env["PATH"] = str(bin_dir) + os.pathsep + env.get("PATH", "")
    password_file = directory / "password"
    password_file.write_text(password + "\n")
    password_file.chmod(0o600)
    data = directory / "pgdata"
    with (directory / "initdb.log").open("w") as log:
        subprocess.run(
            [
                str(bin_dir / "initdb"),
                "-D",
                str(data),
                "--username",
                user,
                "--pwfile",
                str(password_file),
                "--auth-host=scram-sha-256",
                "--auth-local=scram-sha-256",
                "--no-locale",
                "--encoding=UTF8",
            ],
            env=env,
            stdout=log,
            stderr=subprocess.STDOUT,
            check=True,
            timeout=30,
        )
    with (directory / "postgres.log").open("w") as log:
        process = subprocess.Popen(
            [str(bin_dir / "postgres"), "-D", str(data), "-h", "127.0.0.1", "-p", str(port), "-k", str(directory)],
            env=env,
            stdout=log,
            stderr=subprocess.STDOUT,
        )
        try:
            deadline = time.monotonic() + 15
            while True:
                if process.poll() is not None:
                    raise StorageExerciseError("temporary PostgreSQL exited during startup")
                try:
                    with psycopg.connect(
                        host="127.0.0.1",
                        port=port,
                        user=user,
                        password=password,
                        dbname="postgres",
                        connect_timeout=1,
                        autocommit=True,
                    ) as admin:
                        admin.execute("CREATE DATABASE museum_source")
                        admin.execute("CREATE DATABASE museum_restore")
                    break
                except psycopg.OperationalError:
                    if time.monotonic() >= deadline:
                        raise StorageExerciseError("temporary PostgreSQL startup timed out") from None
                    time.sleep(0.05)
            url = URL.create(
                "postgresql+psycopg",
                username=user,
                password=password,
                host="127.0.0.1",
                port=port,
                database="museum_source",
            ).render_as_string(hide_password=False)
            yield {
                **env,
                "PGHOST": "127.0.0.1",
                "PGPORT": str(port),
                "PGUSER": user,
                "PGPASSWORD": password,
                "PGDATABASE": "museum_source",
                "KNOWLEDGE_TEST_POSTGRES_URL": url,
            }
        finally:
            stop(process)


@contextmanager
def native_redis(binary: Path, directory: Path):
    password, port = secrets.token_urlsafe(24), fresh_port()
    config = directory / "redis.conf"
    config.write_text(
        f"bind 127.0.0.1\nport {port}\nprotected-mode yes\nrequirepass {password}\n"
        f'dir {directory}\nsave ""\nappendonly no\ndaemonize no\nloglevel warning\n'
    )
    config.chmod(0o600)
    with (directory / "redis.log").open("w") as log:
        process = subprocess.Popen([str(binary), str(config)], stdout=log, stderr=subprocess.STDOUT)
        url = f"redis://:{quote(password, safe='')}@127.0.0.1:{port}/0"
        client = redis.Redis.from_url(url, socket_connect_timeout=1, socket_timeout=1)
        try:
            deadline = time.monotonic() + 10
            while True:
                if process.poll() is not None:
                    raise StorageExerciseError("temporary Redis exited during startup")
                try:
                    if client.ping():
                        break
                except redis.RedisError:
                    if time.monotonic() >= deadline:
                        raise StorageExerciseError("temporary Redis startup timed out") from None
                    time.sleep(0.05)
            yield url
        finally:
            client.close()
            stop(process)


CURATOR = Principal(
    "isolated-storage-curator",
    frozenset({"knowledge.read", "knowledge.write", "knowledge.ingest", "evidence.curate", "exhibition.curate"}),
)


def seed_and_check(url: str) -> dict:
    engine = make_engine(url)
    try:
        migrate(engine)
        gateway = KnowledgeGateway(engine)
        source = {
            "source_id": "native-source",
            "title": "Self-created native storage fixture",
            "source_type": "catalog",
            "authority": "A1",
            "citation": "synthetic test only",
            "rights": "test only",
            "version": 1,
            "review_status": "approved",
        }
        gateway.execute("source.create", {"payload": source}, CURATOR)
        gateway.execute(
            "entity.create",
            {
                "payload": {
                    "entity_id": "native-exhibit",
                    "entity_type": "exhibit",
                    "name": "合成展品",
                    "aliases": [],
                    "source_ids": ["native-source"],
                }
            },
            CURATOR,
        )
        doc, stream = Document(), io.BytesIO()
        doc.add_paragraph("合成展品材质为青铜。")
        doc.save(stream)
        gateway.execute(
            "document.ingest",
            {
                "source_id": "native-source",
                "filename": "native.docx",
                "content_base64": base64.b64encode(stream.getvalue()).decode(),
            },
            CURATOR,
        )
        chunk = gateway.execute("source.chunks", {"source_id": "native-source"}, CURATOR)[0]
        gateway.execute("chunk.bind", {"chunk_id": chunk["chunk_id"], "entity_ids": ["native-exhibit"]}, CURATOR)
        gateway.execute(
            "assertion.create",
            {
                "payload": {
                    "assertion_id": "native-assertion",
                    "entity_id": "native-exhibit",
                    "predicate": "material",
                    "value": "青铜",
                    "source_id": "native-source",
                    "source_version": 1,
                    "chunk_id": chunk["chunk_id"],
                    "quote": "材质为青铜",
                    "relation": "direct",
                    "review_status": "approved",
                }
            },
            CURATOR,
        )
        assert (
            gateway.execute("evidence.evaluate", {"entity_id": "native-exhibit", "predicate": "material"}, CURATOR)[
                "status"
            ]
            == "CONFIRMED"
        )
        migrate_exhibition(engine)
        catalogue = json.loads((ROOT / "config/exhibition.demo.json").read_text())
        exhibition = ExhibitionGateway(SQLCatalogueStore(engine))
        exhibition.execute("catalogue.publish", {"registry": catalogue, "expected_revision": 0}, CURATOR)

        def publish(_):
            local_engine = make_engine(url)
            try:
                return SQLCatalogueStore(local_engine).publish(catalogue, 1)
            except ToolError as error:
                return error.code
            finally:
                local_engine.dispose()

        with ThreadPoolExecutor(2) as pool:
            attempts = list(pool.map(publish, range(2)))
        assert sum(isinstance(value, dict) for value in attempts) == 1
        assert "exhibition_revision_conflict" in attempts
        assert exhibition.store.read()["revision"] == 2
        return {"knowledge_evidence": "CONFIRMED", "catalogue_revision": 2, "postgres_catalogue_cas": "PASS"}
    finally:
        engine.dispose()


def check_restored(url: str) -> dict:
    engine = make_engine(url)
    try:
        gateway = KnowledgeGateway(engine)
        query = {"entity_id": "native-exhibit", "predicate": "material"}
        assert gateway.execute("evidence.evaluate", query, CURATOR)["status"] == "CONFIRMED"
        assert SQLCatalogueStore(engine).read()["revision"] == 2
        gateway.execute("assertion.review", {"assertion_id": "native-assertion", "review_status": "rejected"}, CURATOR)
        assert gateway.execute("evidence.evaluate", query, CURATOR)["status"] == "UNKNOWN"
        return {"knowledge_and_catalogue_restored": True, "review_revocation_after_restore": "UNKNOWN"}
    finally:
        engine.dispose()


def operator_command(arguments: list[str], env: dict[str, str], *, expect_rejection: bool = False) -> dict:
    command_env = {**env, "PYTHONPATH": str(ROOT / "services/museum-ops")}
    result = subprocess.run(
        [sys.executable, "-m", "museum_ops", *arguments],
        cwd=ROOT,
        check=False,
        env=command_env,
        capture_output=True,
        text=True,
        timeout=60,
    )
    body = json.loads(result.stdout)
    if expect_rejection:
        if result.returncode != 1 or body != {"error": "operator_operation_failed", "type": "ValueError"}:
            raise StorageExerciseError("unsafe restore target was not rejected as expected")
        return {"rejected": True, "error_type": "ValueError"}
    if result.returncode:
        raise StorageExerciseError("isolated operator command failed")
    return body


def run(pg_bin: Path, redis_binary: Path, artifacts: Path) -> dict:
    for binary in ("initdb", "postgres", "pg_dump", "pg_restore"):
        if not (pg_bin / binary).is_file():
            raise StorageExerciseError("native PostgreSQL binaries not found")
    if not redis_binary.is_file():
        raise StorageExerciseError("native Redis binary not found")
    artifacts.mkdir(mode=0o700, parents=True, exist_ok=True)
    if artifacts.stat().st_mode & 0o077:
        raise StorageExerciseError("artifact directory must be private (mode 700)")
    report = {
        "scope": "isolated-native-storage-verification",
        "postgres_version": subprocess.check_output([str(pg_bin / "postgres"), "--version"], text=True).strip(),
        "redis_version": subprocess.check_output([str(redis_binary), "--version"], text=True).strip(),
        "production_data_used": False,
        "docker_used": False,
        "completed": False,
    }
    with tempfile.TemporaryDirectory(prefix="museum-native-storage-", dir="/tmp") as directory:
        root = Path(directory)
        with native_postgres(pg_bin, root) as env, native_redis(redis_binary, root) as redis_url:
            env["CONTEXT_TEST_REDIS_URL"] = redis_url
            report["before_backup"] = seed_and_check(env["KNOWLEDGE_TEST_POSTGRES_URL"])
            backup = root / "backup"
            operator_command(["backup-postgres", str(backup)], env)
            restored_env = {**env, "PGDATABASE": "museum_restore"}
            report["postgres_restore"] = operator_command(["restore-postgres", str(backup)], restored_env)
            restored_url = URL.create(
                "postgresql+psycopg",
                username=env["PGUSER"],
                password=env["PGPASSWORD"],
                host=env["PGHOST"],
                port=int(env["PGPORT"]),
                database="museum_restore",
            ).render_as_string(hide_password=False)
            report["after_restore"] = check_restored(restored_url)
            report["restore_guards"] = {
                "original_database": operator_command(["restore-postgres", str(backup)], env, expect_rejection=True),
                "nonempty_database": operator_command(
                    ["restore-postgres", str(backup)], restored_env, expect_rejection=True
                ),
            }
            verification = make_engine(restored_url)
            try:
                status = KnowledgeGateway(verification).execute(
                    "evidence.evaluate", {"entity_id": "native-exhibit", "predicate": "material"}, CURATOR
                )["status"]
                assert status == "UNKNOWN"
                report["restore_guards"]["rejected_restore_preserved_review_state"] = True
            finally:
                verification.dispose()
            with (artifacts / "runner.log").open("w") as log:
                result = subprocess.run(
                    [
                        sys.executable,
                        "scripts/run_full_regression.py",
                        "--require-integrations",
                        "--output",
                        str(artifacts / "gates"),
                    ],
                    cwd=ROOT,
                    check=False,
                    env=env,
                    stdout=log,
                    stderr=subprocess.STDOUT,
                    timeout=300,
                )
            report["regression"] = json.loads((artifacts / "gates/report.json").read_text())
            if result.returncode or report["regression"]["pytest"]["skipped"]:
                raise StorageExerciseError("strict native storage regression failed; inspect local artifacts")
        report["temporary_processes_stopped"] = True
    report.update(completed=True, temporary_cluster_removed=True)
    return report


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--pg-bin", type=Path, default=Path(shutil.which("pg_config") or "/missing").parent)
    parser.add_argument("--redis-server", type=Path, required=True)
    parser.add_argument("--artifacts", type=Path, default=ROOT / "var/native-storage-regression")
    parser.add_argument("--output", type=Path, default=ROOT / "docs/evaluation/native-storage-report.json")
    args = parser.parse_args()
    try:
        report = run(args.pg_bin.resolve(), args.redis_server.resolve(), args.artifacts.resolve())
    except (StorageExerciseError, subprocess.SubprocessError) as error:
        report = {"scope": "isolated-native-storage-verification", "completed": False, "error": type(error).__name__}
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(report, indent=2) + "\n")
        return 1
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, indent=2) + "\n")
    print(
        json.dumps(
            {
                "completed": report["completed"],
                "pytest": report["regression"]["pytest"],
                "postgres_restore": report["postgres_restore"],
                "temporary_cluster_removed": True,
            }
        )
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
