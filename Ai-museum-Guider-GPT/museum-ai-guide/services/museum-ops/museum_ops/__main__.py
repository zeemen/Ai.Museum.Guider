from __future__ import annotations

import argparse
import json
import os
import subprocess
import time
import zipfile
from pathlib import Path

from .backups import backup_sqlite, postgres_backup, postgres_restore, restore_sqlite
from .monitoring import Watchdog, probe, soak
from .releases import IMAGE, activate, deployment_plan, install, package


def main() -> int:
    parser = argparse.ArgumentParser(description="Explicit museum operator release tools")
    sub = parser.add_subparsers(dest="command", required=True)
    p = sub.add_parser("package")
    p.add_argument("--root", type=Path, default=Path.cwd())
    p.add_argument("--output", type=Path, required=True)
    p.add_argument("--release", required=True)
    p.add_argument("--revision", required=True)
    p = sub.add_parser("install")
    p.add_argument("archive", type=Path)
    p.add_argument("--sha256", required=True)
    p.add_argument("--root", type=Path, required=True)
    for name in ("activate", "rollback"):
        p = sub.add_parser(name)
        p.add_argument("--root", type=Path, required=True)
        p.add_argument("--release", required=True)
    p = sub.add_parser("plan")
    p.add_argument("--release-path", type=Path, required=True)
    p.add_argument("--image", required=True)
    for name in ("backup-sqlite", "restore-sqlite"):
        p = sub.add_parser(name)
        p.add_argument("source", type=Path)
        p.add_argument("destination", type=Path)
    for name in ("backup-postgres", "restore-postgres"):
        p = sub.add_parser(name)
        p.add_argument("directory", type=Path)
    for name in ("check", "soak", "watch"):
        p = sub.add_parser(name)
        p.add_argument("--endpoints", type=Path, required=True)
        p.add_argument("--output", type=Path, required=True)
        if name == "soak":
            p.add_argument("--duration-seconds", type=float, default=259200)
            p.add_argument("--interval-seconds", type=float, default=30)
        if name == "watch":
            p.add_argument("--cycles", type=int, default=1)
            p.add_argument("--interval-seconds", type=int, default=30)
            p.add_argument("--restart", action="store_true")
            p.add_argument("--compose", type=Path)
    args = parser.parse_args()
    try:
        if args.command == "package":
            result = package(args.root, args.output, args.release, args.revision)
        elif args.command == "install":
            result = install(args.archive, args.sha256, args.root)
        elif args.command in ("activate", "rollback"):
            result = activate(args.root, args.release)
        elif args.command == "plan":
            result = deployment_plan(args.release_path, args.image)
        elif args.command == "backup-sqlite":
            result = backup_sqlite(args.source, args.destination)
        elif args.command == "restore-sqlite":
            result = restore_sqlite(args.source, args.destination)
        elif args.command == "backup-postgres":
            result = postgres_backup(args.directory)
        elif args.command == "restore-postgres":
            result = postgres_restore(args.directory)
        else:
            if args.endpoints.resolve() == args.output.resolve():
                raise ValueError("output must not overwrite endpoint configuration")
            endpoints = json.loads(args.endpoints.read_text())
            if (
                not isinstance(endpoints, dict)
                or not endpoints
                or set(endpoints) - {"knowledge", "context", "agent", "cms"}
            ):
                raise ValueError("known service endpoint mapping required")
            if args.command == "soak":
                result = soak(endpoints, args.duration_seconds, args.interval_seconds)
            elif args.command == "check":
                checks = {name: probe(url) for name, url in endpoints.items()}
                result = {"services": checks, "healthy": all(item["healthy"] for item in checks.values())}
            else:
                if not 0 <= args.cycles <= 100000 or not 1 <= args.interval_seconds <= 60:
                    raise ValueError("invalid watch loop")
                if args.restart and (not args.compose or not IMAGE.fullmatch(os.getenv("MUSEUM_IMAGE", ""))):
                    raise ValueError("restart requires explicit compose and pinned image")
                guards = {name: Watchdog() for name in endpoints}
                result = {"cycles": 0, "restart_attempts": 0, "last": {}, "automatic_restart_enabled": args.restart}
                while args.cycles == 0 or result["cycles"] < args.cycles:
                    for name, url in endpoints.items():
                        action = guards[name].observe(probe(url)["healthy"], time.monotonic())
                        result["last"][name] = action
                        if action == "restart_admitted" and args.restart:
                            result["restart_attempts"] += 1
                            subprocess.run(
                                ["docker", "compose", "-f", str(args.compose), "restart", name],
                                check=True,
                                timeout=60,
                                stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL,
                            )
                    result["cycles"] += 1
                    args.output.parent.mkdir(parents=True, exist_ok=True)
                    args.output.write_text(json.dumps(result, indent=2) + "\n")
                    if args.cycles == 0 or result["cycles"] < args.cycles:
                        time.sleep(args.interval_seconds)
            args.output.parent.mkdir(parents=True, exist_ok=True)
            args.output.write_text(json.dumps(result, indent=2) + "\n")
        print(json.dumps(result))
        if args.command == "watch" and any(state != "healthy" for state in result["last"].values()):
            return 1
        if args.command == "check" and not result["healthy"]:
            return 1
        if args.command == "soak" and not (result["completed"] and result["all_checks_healthy"]):
            return 1
        return 0
    except (ValueError, OSError, KeyError, zipfile.BadZipFile, subprocess.SubprocessError) as exc:
        print(json.dumps({"error": "operator_operation_failed", "type": type(exc).__name__}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
