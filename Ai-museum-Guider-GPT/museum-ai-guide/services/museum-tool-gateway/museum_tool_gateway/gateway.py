from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from jsonschema import Draft202012Validator, ValidationError
from referencing import Registry


@dataclass(frozen=True)
class Principal:
    subject: str
    permissions: frozenset[str]


class ToolError(Exception):
    def __init__(self, code: str, status: int) -> None:
        self.code = code
        self.status = status
        super().__init__(code)


class ToolGateway:
    def __init__(self) -> None:
        self._tools: dict[str, tuple[str, Draft202012Validator, Callable[..., Any]]] = {}

    def register(
        self, name: str, permission: str, schema: dict, handler: Callable[..., Any], registry: Registry | None = None
    ) -> None:
        if name in self._tools:
            raise ValueError("Duplicate tool registration")
        Draft202012Validator.check_schema(schema)
        validator = Draft202012Validator(schema, registry=registry or Registry())
        self._tools[name] = (permission, validator, handler)

    def execute(self, name: str, arguments: dict, principal: Principal) -> Any:
        if name not in self._tools:
            raise ToolError("unknown_tool", 404)
        permission, validator, handler = self._tools[name]
        if permission not in principal.permissions:
            raise ToolError("not_allowed", 403)
        try:
            validator.validate(arguments)
        except ValidationError as exc:
            raise ToolError("invalid_arguments", 422) from exc
        return handler(**arguments)
