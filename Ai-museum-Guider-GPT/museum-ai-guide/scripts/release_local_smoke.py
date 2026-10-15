"""Temporary source install/rollback, SQLite restore, live HTTP and short soak exercise."""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

from fastapi import FastAPI

ROOT = Path(__file__).resolve().parents[1]
for name in ("museum-ops", "museum-cms", "museum-agent", "museum-knowledge", "museum-tool-gateway"):
    sys.path.insert(0, str(ROOT / "services" / name))
from cms_http_smoke import serve
from museum_ops.backups import backup_sqlite, restore_sqlite
from museum_ops.monitoring import probe, soak
from museum_ops.releases import activate, install, package


def run():
    with tempfile.TemporaryDirectory(prefix="museum-release-exercise-") as directory:
        root = Path(directory)
        for release in ("fixture-v1", "fixture-v2"):
            archive = root / (release + ".zip")
            metadata = package(ROOT, archive, release, "0" * 40)
            install(archive, metadata["archive_sha256"], root / "install")
            activate(root / "install", release)
        activate(root / "install", "fixture-v1")
        assert (root / "install/current").resolve().name == "fixture-v1"
        database = root / "source.db"
        with sqlite3.connect(database) as db:
            db.execute("CREATE TABLE fixture(value TEXT)")
            db.execute("INSERT INTO fixture VALUES (?)", ("synthetic",))
        backup_sqlite(database, root / "backup")
        restore_sqlite(root / "backup", root / "restore.db")
        with sqlite3.connect(root / "restore.db") as db:
            assert db.execute("SELECT value FROM fixture").fetchone()[0] == "synthetic"
        app = FastAPI()

        @app.get("/health")
        def health():
            return {"status": "ok"}

        with serve(app) as url:
            assert probe(url + "/health")["healthy"]
            short_soak = soak({"fixture": url + "/health"}, duration_seconds=1, interval_seconds=1)
            assert short_soak["completed"] and short_soak["all_checks_healthy"]
        compose_validated = False
        if shutil.which("docker"):
            config = root / "config"
            config.mkdir()
            for name in ("postgres", "redis", "knowledge", "context", "agent", "cms"):
                (config / (name + ".env")).write_text("")
            (config / "terminal-bindings.json").write_text("{}")
            env = {
                **os.environ,
                "MUSEUM_IMAGE": "fixture/museum@sha256:" + "a" * 64,
                "POSTGRES_IMAGE": "fixture/postgres@sha256:" + "b" * 64,
                "REDIS_IMAGE": "fixture/redis@sha256:" + "c" * 64,
                "MUSEUM_CONFIG_DIR": str(config),
                "MUSEUM_RELEASE_FILE": str(root / "install/current/release.json"),
            }
            result = subprocess.run(
                [
                    "docker",
                    "compose",
                    "-f",
                    str(ROOT / "infra/docker-compose.production.yml"),
                    "config",
                    "--format",
                    "json",
                ],
                env=env,
                capture_output=True,
                check=True,
                timeout=15,
            )
            parsed = json.loads(result.stdout)
            assert set(parsed["services"]) == {"postgres", "redis", "knowledge", "context", "agent", "cms"}
            assert all(service["network_mode"] == "host" for service in parsed["services"].values())
            assert all(parsed["services"][name]["read_only"] for name in ("knowledge", "context", "agent", "cms"))
            compose_validated = True
        return {
            "batch": "AC-111-120",
            "mode": "temporary-local-release-exercise",
            "source_revision": "fixture-only",
            "package_install_rollback": "PASS",
            "sqlite_backup_restore": "PASS",
            "live_http_health": "PASS",
            "short_soak": short_soak,
            "compose_config_validated": compose_validated,
            "docker_image_build": None,
            "hosted_ci_run": None,
            "real_72h_soak": None,
            "postgres_restore": None,
            "physical_device_acceptance": None,
            "production_deployment": None,
        }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=ROOT / "docs/evaluation/release-local-report.json")
    args = parser.parse_args()
    report = run()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps(report))


if __name__ == "__main__":
    main()
