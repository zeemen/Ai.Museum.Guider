from __future__ import annotations

import json
from pathlib import Path

from jsonschema import Draft202012Validator, ValidationError
from referencing import Registry, Resource

ROOT = Path(__file__).resolve().parents[3]
SCHEMAS = {
    p.stem.removesuffix(".schema"): json.loads(p.read_text())
    for p in (ROOT / "contracts/knowledge").glob("*.schema.json")
}
REGISTRY = Registry().with_resources((value["$id"], Resource.from_contents(value)) for value in SCHEMAS.values())


class KnowledgeError(Exception):
    def __init__(self, code: str, status: int = 422) -> None:
        self.code = code
        self.status = status
        super().__init__(code)


def validate(kind: str, value: dict) -> None:
    try:
        Draft202012Validator(SCHEMAS[kind], registry=REGISTRY).validate(value)
    except ValidationError as exc:
        raise KnowledgeError("invalid_contract") from exc
