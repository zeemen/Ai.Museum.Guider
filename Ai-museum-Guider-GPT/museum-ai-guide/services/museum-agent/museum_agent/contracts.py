from __future__ import annotations

import json
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker, ValidationError
from referencing import Registry, Resource

ROOT = Path(__file__).resolve().parents[3]
SCHEMAS = {
    p.relative_to(ROOT / "contracts").as_posix(): json.loads(p.read_text())
    for p in (ROOT / "contracts").rglob("*.schema.json")
}
REGISTRY = Registry().with_resources((s["$id"], Resource.from_contents(s)) for s in SCHEMAS.values() if "$id" in s)


class AgentError(Exception):
    def __init__(self, code: str, status: int = 422):
        self.code, self.status = code, status
        super().__init__(code)


def validate(name: str, value: dict):
    try:
        Draft202012Validator(SCHEMAS[name], registry=REGISTRY, format_checker=FormatChecker()).validate(value)
    except ValidationError as exc:
        raise AgentError("invalid_contract") from exc
