from __future__ import annotations

from contextvars import ContextVar
from functools import partial

from museum_tool_gateway.gateway import Principal, ToolGateway

from .resolver import ContextResolver

ID = {"type": "string", "pattern": "^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$"}
REVISION = {"type": "integer", "minimum": 1}
TEXT = {"type": "string", "minLength": 1, "maxLength": 2000, "pattern": "\\S"}


def arguments(props: dict, required: list[str]) -> dict:
    return {"type": "object", "additionalProperties": False, "properties": props, "required": required}


class ContextGateway:
    def __init__(self, resolver: ContextResolver) -> None:
        self.resolver = resolver
        self._principal: ContextVar[Principal] = ContextVar("context_principal")
        self._tools = ToolGateway()
        definitions: list[tuple[str, str, str, dict, list[str]]] = [
            ("session.open", "context.write", "open", {"terminal_id": ID}, ["terminal_id"]),
            ("context.get", "context.read", "get", {"session_id": ID}, ["session_id"]),
            (
                "exhibit.select",
                "context.write",
                "select",
                {"session_id": ID, "entity_id": ID, "expected_revision": REVISION},
                ["session_id", "entity_id", "expected_revision"],
            ),
            (
                "exhibit.select_alias",
                "context.write",
                "select_alias",
                {"session_id": ID, "label": TEXT, "expected_revision": REVISION},
                ["session_id", "label", "expected_revision"],
            ),
            (
                "snapshot.get",
                "context.read",
                "snapshot",
                {"session_id": ID, "snapshot_id": ID},
                ["session_id", "snapshot_id"],
            ),
            (
                "conversation.append",
                "context.write",
                "append_turn",
                {
                    "session_id": ID,
                    "turn_id": ID,
                    "context_snapshot_id": ID,
                    "user_text": TEXT,
                    "assistant_text": {"type": "string", "maxLength": 4000},
                    "expected_revision": REVISION,
                },
                ["session_id", "turn_id", "context_snapshot_id", "user_text", "assistant_text", "expected_revision"],
            ),
            (
                "reference.resolve",
                "context.read",
                "reference",
                {"session_id": ID, "text": TEXT},
                ["session_id", "text"],
            ),
            (
                "reference.resolve_snapshot",
                "context.read",
                "reference_at",
                {"session_id": ID, "snapshot_id": ID, "text": TEXT},
                ["session_id", "snapshot_id", "text"],
            ),
            ("context.replay", "context.read", "replay", {"session_id": ID}, ["session_id"]),
        ]
        for operation, permission, method, props, required in definitions:
            self._tools.register(operation, permission, arguments(props, required), partial(self._invoke, method))

    def _invoke(self, method: str, **payload):
        return getattr(self.resolver, method)(principal=self._principal.get(), **payload)

    def execute(self, operation: str, payload: dict, principal: Principal):
        token = self._principal.set(principal)
        try:
            return self._tools.execute(operation, payload, principal)
        finally:
            self._principal.reset(token)
