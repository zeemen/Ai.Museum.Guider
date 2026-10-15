from __future__ import annotations

import hashlib
import io
import json
import os
import re
import shutil
import stat
import tempfile
import zipfile
from datetime import UTC, datetime
from pathlib import Path, PurePosixPath

from jsonschema import Draft202012Validator, ValidationError

ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,79}\Z")
IMAGE = re.compile(r"[A-Za-z0-9][A-Za-z0-9./:_-]*@sha256:[a-f0-9]{64}\Z")
LIMIT = 100_000_000
CONFIGS = {
    "agent-policy.json",
    "context-policy.json",
    "evidence-policy.json",
    "exhibition-policy.json",
    "exhibition.demo.json",
    "explanation-policy.json",
    "interaction-policy.json",
    "museum-tools.demo.json",
    "terminal-bindings.demo.json",
}


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def safe_name(name: str) -> bool:
    path = PurePosixPath(name)
    return bool(
        name
        and not path.is_absolute()
        and ":" not in name
        and "\\" not in name
        and all(part not in ("", ".", "..") for part in name.split("/"))
    )


def package(root: Path, output: Path, release_id: str, revision: str) -> dict:
    if not ID.fullmatch(release_id) or not re.fullmatch("[a-f0-9]{40}", revision):
        raise ValueError("release id and full source revision required")
    if output.exists() or output.with_suffix(output.suffix + ".sha256").exists():
        raise ValueError("output already exists")
    files: dict[str, bytes] = {}
    allowed = {
        ".py",
        ".json",
        ".md",
        ".html",
        ".js",
        ".css",
        ".yml",
        ".yaml",
        ".txt",
        ".lock",
        ".h",
        ".cpp",
        ".cs",
        ".uplugin",
        ".sh",
    }
    for directory in ("services", "contracts", "config", "infra", "scripts", "tests", "prompts", "apps"):
        if (root / directory).is_symlink():
            raise ValueError("release source directories must not be symlinks")
        for path in sorted((root / directory).rglob("*")):
            relative = path.relative_to(root)
            if path.is_symlink():
                raise ValueError("release sources must not contain symlinks")
            if not path.is_file() or any(
                part.startswith(".") or part in ("__pycache__", "node_modules") for part in relative.parts
            ):
                continue
            if directory == "config" and path.name not in CONFIGS:
                continue
            if (
                path.suffix not in allowed
                and path.name != "Dockerfile"
                and not (directory == "infra" and path.name.endswith(".env.example"))
            ):
                continue
            if any(word in path.name.lower() for word in ("secret", "credential")):
                continue
            files[relative.as_posix()] = path.read_bytes()
    for name in (
        "README.md",
        "CHANGELOG.md",
        "AGENTS.md",
        "pyproject.toml",
        "Makefile",
        ".env.example",
        ".dockerignore",
        "docs/AC-111-120.md",
        "docs/pilot-deployment-checklist.md",
    ):
        if (root / name).is_symlink():
            raise ValueError("release sources must not contain symlinks")
        if (root / name).is_file():
            files[name] = (root / name).read_bytes()
    built = datetime.now(UTC).isoformat()
    files["release.json"] = json.dumps(
        {
            "schema": "museum-release/0.1",
            "release_id": release_id,
            "revision": revision,
            "environment": "staging",
            "built_at": built,
            "contracts": {"knowledge_database": "2", "response_plan": "museum-response-plan/1.0"},
        },
        sort_keys=True,
    ).encode()
    if sum(map(len, files.values())) > LIMIT:
        raise ValueError("release too large")
    manifest: dict = {
        "schema": "museum-release-bundle/0.1",
        "release_id": release_id,
        "revision": revision,
        "knowledge_schema": 2,
        "files": {k: digest(v) for k, v in sorted(files.items())},
    }
    files["bundle.json"] = json.dumps(manifest, sort_keys=True).encode()
    output.parent.mkdir(parents=True, exist_ok=True)
    # Exclusive create prevents accidentally replacing an existing release artifact.
    target = output.open("xb")
    try:
        with target, zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            for name, data in sorted(files.items()):
                info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
                info.external_attr = 0o100644 << 16
                info.compress_type = zipfile.ZIP_DEFLATED
                archive.writestr(info, data)
    except BaseException:
        output.unlink(missing_ok=True)
        raise
    checksum = digest(output.read_bytes())
    with output.with_suffix(output.suffix + ".sha256").open("x") as sidecar:
        sidecar.write(checksum + "\n")
    return {
        "release_id": release_id,
        "archive_sha256": checksum,
        "files": len(manifest["files"]),
        "image_built": False,
        "deployed": False,
    }


def read_bundle(archive: Path, expected_sha256: str) -> tuple[dict, dict[str, bytes]]:
    if not re.fullmatch("[a-f0-9]{64}", expected_sha256) or archive.stat().st_size > LIMIT:
        raise ValueError("invalid checksum or package size")
    data = archive.read_bytes()
    if digest(data) != expected_sha256:
        raise ValueError("package checksum mismatch")
    with zipfile.ZipFile(io.BytesIO(data)) as source:
        entries = source.infolist()
        names = [item.filename for item in entries]
        if len(names) > 10000 or len(set(names)) != len(names) or sum(item.file_size for item in entries) > LIMIT:
            raise ValueError("invalid package size or duplicate members")
        for item in entries:
            if not safe_name(item.filename) or stat.S_ISLNK(item.external_attr >> 16) or item.is_dir():
                raise ValueError("unsafe package member")
        files = {name: source.read(name) for name in names}
    manifest = json.loads(files["bundle.json"])
    try:
        schema = json.loads((Path(__file__).resolve().parents[3] / "contracts/ops/bundle.schema.json").read_text())
        Draft202012Validator(schema).validate(manifest)
    except ValidationError as exc:
        raise ValueError("invalid bundle manifest") from exc
    if (
        set(manifest) != {"schema", "release_id", "revision", "knowledge_schema", "files"}
        or manifest["schema"] != "museum-release-bundle/0.1"
        or not ID.fullmatch(manifest["release_id"])
        or not re.fullmatch("[a-f0-9]{40}", manifest["revision"])
        or manifest["knowledge_schema"] != 2
        or not isinstance(manifest["files"], dict)
        or set(files) != set(manifest["files"]) | {"bundle.json"}
    ):
        raise ValueError("invalid bundle manifest")
    for name, checksum in manifest["files"].items():
        if digest(files[name]) != checksum:
            raise ValueError("member checksum mismatch")
    release = json.loads(files["release.json"])
    if release["release_id"] != manifest["release_id"] or release["revision"] != manifest["revision"]:
        raise ValueError("release identity mismatch")
    return manifest, files


def install(archive: Path, expected_sha256: str, install_root: Path) -> dict:
    manifest, files = read_bundle(archive, expected_sha256)
    releases = install_root.resolve() / "releases"
    releases.mkdir(parents=True, exist_ok=True)
    if releases.is_symlink():
        raise ValueError("releases directory must not be a symlink")
    destination = releases / manifest["release_id"]
    if destination.exists() or destination.is_symlink():
        raise ValueError("release already installed")
    staging = Path(tempfile.mkdtemp(prefix=".install-", dir=releases))
    try:
        for name, data in files.items():
            path = staging / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(data)
        os.rename(staging, destination)
    finally:
        if staging.exists():
            shutil.rmtree(staging)
    return {"release_id": manifest["release_id"], "installed": True, "activated": False}


def activate(install_root: Path, release_id: str) -> dict:
    if not ID.fullmatch(release_id):
        raise ValueError("invalid release id")
    root = install_root.resolve()
    if (root / "releases").is_symlink():
        raise ValueError("releases directory must not be a symlink")
    target = root / "releases" / release_id
    if target.is_symlink() or target.resolve().parent != (root / "releases").resolve():
        raise ValueError("unsafe release target")
    manifest = json.loads((target / "bundle.json").read_text())
    if manifest["release_id"] != release_id or manifest["knowledge_schema"] != 2:
        raise ValueError("incompatible release")
    for name, checksum in manifest["files"].items():
        path = target / name
        if (
            not safe_name(name)
            or path.is_symlink()
            or not path.resolve().is_relative_to(target.resolve())
            or digest(path.read_bytes()) != checksum
        ):
            raise ValueError("installed release changed")
    current = root / "current"
    if current.exists() and not current.is_symlink():
        raise ValueError("current pointer is not a symlink")
    link = root / (".current-" + release_id)
    if link.exists() or link.is_symlink():
        raise ValueError("activation already pending")
    try:
        link.symlink_to(Path("releases") / release_id, target_is_directory=True)
        os.replace(link, current)
    finally:
        link.unlink(missing_ok=True)
    return {
        "release_id": release_id,
        "source_pointer_updated": True,
        "containers_restarted": False,
        "database_downgraded": False,
    }


def deployment_plan(release_path: Path, image: str) -> dict:
    if not IMAGE.fullmatch(image):
        raise ValueError("immutable image digest required")
    return {
        "image": image,
        "compose_file": str(release_path / "infra/docker-compose.production.yml"),
        "apply": ["docker", "compose", "-f", str(release_path / "infra/docker-compose.production.yml"), "up", "-d"],
        "automatic_migration": False,
        "executed": False,
    }
