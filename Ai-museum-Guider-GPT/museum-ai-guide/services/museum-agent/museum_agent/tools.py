"""Museum business tools. Device sinks are deny-by-default and require explicit binding."""

from __future__ import annotations

import copy
from contextvars import ContextVar
from typing import Protocol

from museum_tool_gateway.gateway import Principal, ToolError, ToolGateway

from .contracts import AgentError, validate


class DeviceSink(Protocol):
    def show(self, media_id: str, session_id: str) -> None: ...


class ControlSink(Protocol):
    def stop(self, session_id: str) -> None: ...


class MuseumTools:
    def __init__(
        self,
        registry: dict,
        *,
        device: DeviceSink | None = None,
        control: ControlSink | None = None,
        exhibition=None,
        context=None,
    ):
        validate("agent/museum-tools-registry.schema.json", registry)
        for collection, key in (("facilities", "facility_id"), ("media", "media_id")):
            ids = [item[key] for item in registry[collection]]
            if len(ids) != len(set(ids)):
                raise AgentError("duplicate_registry_id")
        self.exhibition, self.context = exhibition, context
        self.actor: ContextVar[Principal] = ContextVar("museum_tool_actor")
        self.registry = copy.deepcopy(registry)
        self.device, self.control = device, control
        self.gateway = ToolGateway()
        identifier = {"type": "string", "pattern": "^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$"}

        def schema(properties, optional=()):
            return {
                "type": "object",
                "additionalProperties": False,
                "properties": properties,
                "required": [key for key in properties if key not in optional],
            }

        self.gateway.register(
            "facility.query",
            "facility.read",
            schema(
                {
                    "museum_id": identifier,
                    "gallery_id": identifier,
                    "kind": {"enum": ["restroom", "exit", "service_desk"]},
                }
            ),
            self.facility,
        )
        self.gateway.register(
            "media.list",
            "media.read",
            schema(
                {
                    "museum_id": identifier,
                    "gallery_id": identifier,
                    "entity_id": identifier,
                    "kind": {"enum": ["photo"]},
                }
            ),
            self.media,
        )
        self.gateway.register(
            "media.show",
            "device.show",
            schema(
                {
                    "museum_id": identifier,
                    "gallery_id": identifier,
                    "entity_id": identifier,
                    "media_id": identifier,
                    "session_id": identifier,
                    "request_id": identifier,
                },
                optional=("request_id",),
            ),
            self.show,
        )
        self.gateway.register("conversation.stop", "conversation.stop", schema({"session_id": identifier}), self.stop)

    def call(self, operation: str, payload: dict, principal: Principal):
        token = self.actor.set(principal)
        try:
            if self.exhibition is not None and operation in (
                "facility.query",
                "media.list",
                "poi.resolve",
                "poi.list",
                "route.plan",
            ):
                return self.exhibition.execute(operation, payload, principal)
            return self.gateway.execute(operation, payload, principal)
        finally:
            self.actor.reset(token)

    def facility(self, museum_id: str, gallery_id: str, kind: str) -> dict:
        items = [
            item
            for item in self.registry["facilities"]
            if item["museum_id"] == museum_id
            and item["gallery_id"] == gallery_id
            and item["kind"] == kind
            and item["approved"]
        ]
        return {"items": items, "demo": self.registry["demo"]}

    def media(self, museum_id: str, gallery_id: str, entity_id: str, kind: str) -> dict:
        items = [
            item
            for item in self.registry["media"]
            if item["museum_id"] == museum_id
            and item["gallery_id"] == gallery_id
            and item["entity_id"] == entity_id
            and item["kind"] == kind
            and item["approved"]
            and item["rights"] in ("cleared", "demo-only")
        ]
        return {"items": items, "demo": self.registry["demo"]}

    def show(
        self,
        museum_id: str,
        gallery_id: str,
        entity_id: str,
        media_id: str,
        session_id: str,
        request_id: str | None = None,
    ) -> dict:
        if self.exhibition is not None:
            if self.context is None or self.device is None:
                raise ToolError("display_session_binding_required", 403)
            snapshot = self.context.call("context.get", {"session_id": session_id})
            actor = self.actor.get()
            if (
                snapshot["session_id"] != session_id
                or actor.subject != "terminal:" + snapshot["terminal_id"]
                or snapshot["space"]["museum_id"] != museum_id
                or snapshot["space"]["gallery_id"] != gallery_id
            ):
                raise ToolError("display_session_not_allowed", 403)
            self.exhibition.execute(
                "media.authorize",
                {"museum_id": museum_id, "gallery_id": gallery_id, "entity_id": entity_id, "media_id": media_id},
                actor,
            )
            if not request_id or not hasattr(self.device, "show_request"):
                raise ToolError("display_request_binding_required", 403)
            self.device.show_request(media_id, session_id, request_id)
            return {"media_id": media_id, "shown": True}
        matches = [
            item
            for item in self.media(museum_id, gallery_id, entity_id, "photo")["items"]
            if item["media_id"] == media_id
        ]
        if len(matches) != 1 or matches[0]["rights"] != "cleared" or self.registry["demo"] or self.device is None:
            raise ToolError("device_action_not_allowed", 403)
        self.device.show(media_id, session_id)
        return {"media_id": media_id, "shown": True}

    def stop(self, session_id: str) -> dict:
        if self.control is None:
            raise ToolError("control_sink_not_bound", 503)
        self.control.stop(session_id)
        return {"stopped": True}
