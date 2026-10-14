from __future__ import annotations

import json
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker, ValidationError

ROOT = Path(__file__).resolve().parents[3]


class ContextError(Exception):
    def __init__(self, code: str, status: int = 422) -> None:
        self.code = code
        self.status = status
        super().__init__(code)


def validate(kind: str, value: dict) -> None:
    schema = json.loads((ROOT / "contracts/context" / f"{kind}.schema.json").read_text())
    try:
        Draft202012Validator(schema, format_checker=FormatChecker()).validate(value)
    except ValidationError as exc:
        raise ContextError("invalid_context_contract") from exc
