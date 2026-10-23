from __future__ import annotations

import copy
import json
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
from functools import partial
from pathlib import Path
from typing import Protocol

from jsonschema import Draft202012Validator, FormatChecker, ValidationError
from museum_agent.analytics import EventJournal, analyze, replay
from museum_agent.contracts import AgentError
from museum_tool_gateway.gateway import Principal, ToolError, ToolGateway
from referencing import Registry, Resource

ROOT = Path(__file__).resolve().parents[3]
SCHEMAS = {
    p.relative_to(ROOT / "contracts").as_posix(): json.loads(p.read_text())
    for p in (ROOT / "contracts").rglob("*.schema.json")
}
REGISTRY = Registry().with_resources((s["$id"], Resource.from_contents(s)) for s in SCHEMAS.values() if "$id" in s)
READ = frozenset({"cms.read"})
ROLES = {
    "viewer": READ,
    "editor": READ | {"cms.edit"},
    "curator": READ | {"cms.edit", "cms.review"},
    "device": frozenset({"cms.heartbeat"}),
}


def arguments(properties: dict, required: list[str]) -> dict:
    return {"type": "object", "additionalProperties": False, "properties": properties, "required": required}


ID = {"type": "string", "pattern": "^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$"}
PAGING = arguments(
    {
        "limit": {"type": "integer", "minimum": 1, "maximum": 100},
        "offset": {"type": "integer", "minimum": 0, "maximum": 10000},
    },
    [],
)


def check_timestamp(value: str) -> None:
    try:
        if "T" not in value or datetime.fromisoformat(value).tzinfo is None:
            raise ValueError("timezone required")
    except (ValueError, TypeError) as exc:
        raise ToolError("invalid_timestamp", 422) from exc


class BusinessGateway(Protocol):
    def call(self, operation: str, payload: dict): ...


@dataclass(frozen=True)
class Operator:
    token: str
    role: str
    device_id: str | None = None


class QuestionJournal:
    """Explicit operator import only, bounded by both capacity and received-time TTL."""

    def __init__(
        self,
        *,
        retain_text: bool = False,
        capacity: int = 1000,
        ttl_seconds: int = 86400,
        clock: Callable[[], float] = time.monotonic,
    ):
        if type(capacity) is not int or not 1 <= capacity <= 10000 or not 60 <= ttl_seconds <= 604800:
            raise ValueError("invalid retention")
        self.retain_text, self.capacity, self.ttl_seconds, self.clock = retain_text, capacity, ttl_seconds, clock
        self.records: dict[str, tuple[float, dict]] = {}
        self.lock = threading.Lock()

    def _purge(self) -> None:
        now = self.clock()
        self.records = {k: pair for k, pair in self.records.items() if now - pair[0] < self.ttl_seconds}

    def add(self, record: dict) -> dict:
        try:
            Draft202012Validator(SCHEMAS["cms/question.schema.json"], format_checker=FormatChecker()).validate(record)
        except ValidationError as exc:
            raise ToolError("invalid_question_record", 422) from exc
        check_timestamp(record["observed_at"])
        if "question" in record and (not self.retain_text or not record.get("text_consent")):
            raise ToolError("question_text_collection_disabled", 403)
        with self.lock:
            self._purge()
            previous = self.records.get(record["record_id"])
            if previous:
                if previous[1] != record:
                    raise ToolError("question_record_conflict", 409)
                return {"record_id": record["record_id"], "duplicate": True}
            if len(self.records) >= self.capacity:
                raise ToolError("question_journal_full", 503)
            self.records[record["record_id"]] = (self.clock(), copy.deepcopy(record))
        return {"record_id": record["record_id"], "duplicate": False}

    def list(self, limit: int = 50, offset: int = 0, *, gaps: bool = False) -> dict:
        with self.lock:
            self._purge()
            rows = [
                copy.deepcopy(value[1])
                for value in self.records.values()
                if not gaps or value[1]["evidence_status"] != "CONFIRMED"
            ]
        return {
            "items": rows[offset : offset + limit],
            "total": len(rows),
            "text_collection": self.retain_text,
            "retention_seconds": self.ttl_seconds,
        }


class DeviceRegistry:
    def __init__(self, device_ids: list[str], *, clock: Callable[[], float] = time.monotonic, stale_seconds: int = 30):
        if len(set(device_ids)) != len(device_ids) or not 5 <= stale_seconds <= 3600:
            raise ValueError("invalid devices")
        for identifier in device_ids:
            Draft202012Validator(ID).validate(identifier)
        self.ids, self.clock, self.stale_seconds = device_ids, clock, stale_seconds
        self._beats: dict[str, tuple[float, dict]] = {}
        self._lock = threading.Lock()

    def heartbeat(self, device_id: str, state: str, release_id: str) -> dict:
        if device_id not in self.ids:
            raise ToolError("unknown_device", 404)
        with self._lock:
            self._beats[device_id] = (self.clock(), {"state": state, "release_id": release_id})
        return {"accepted": True}

    def list(self) -> dict:
        with self._lock:
            rows = []
            now = self.clock()
            for identifier in self.ids:
                beat = self._beats.get(identifier)
                age = max(0.0, now - beat[0]) if beat else None
                rows.append(
                    {
                        "device_id": identifier,
                        "heartbeat_status": "unknown"
                        if age is None
                        else "fresh"
                        if age < self.stale_seconds
                        else "stale",
                        "age_seconds": age,
                        "reported": copy.deepcopy(beat[1]) if beat else None,
                    }
                )
        return {"items": rows, "stale_seconds": self.stale_seconds, "physical_verification": None}


class ConsoleGateway:
    def __init__(
        self,
        reader: BusinessGateway,
        writer: BusinessGateway,
        *,
        questions: QuestionJournal,
        devices: DeviceRegistry,
        release: dict,
        events: Callable[[], list[dict]] | None = None,
    ):
        Draft202012Validator(SCHEMAS["cms/release.schema.json"], format_checker=FormatChecker()).validate(release)
        check_timestamp(release["built_at"])
        self.reader, self.writer = reader, writer
        self.questions, self.devices, self.release = questions, devices, copy.deepcopy(release)
        self.journal = EventJournal()
        self.events = events if events is not None else self.journal.snapshot
        self.external_events = events is not None
        self.data_mode = "external-unverified" if events is not None else "empty"
        self._event_lock = threading.Lock()
        self.tools = ToolGateway()
        self._edit_lock = threading.Lock()
        for kind in ("source", "entity", "exhibit", "term", "knowledge-pack"):
            schema = SCHEMAS[f"knowledge/{kind}.schema.json"]
            self.register(f"{kind}.list", "cms.read", PAGING, partial(self.forward, f"{kind}.list", False))
            self.register(
                f"{kind}.get",
                "cms.read",
                arguments({"identifier": ID}, ["identifier"]),
                partial(self.forward, f"{kind}.get", False),
            )
            self.register(
                f"{kind}.create",
                "cms.edit",
                arguments({"payload": schema}, ["payload"]),
                partial(self.edit, f"{kind}.create"),
            )
            # Optimistic comparison at this console; upstream version rules still apply.
            self.register(
                f"{kind}.replace",
                "cms.edit",
                arguments(
                    {"identifier": ID, "payload": schema, "expected": schema}, ["identifier", "payload", "expected"]
                ),
                partial(self.edit, f"{kind}.replace"),
            )
        for op, schema in {
            "source.chunks": arguments({"source_id": ID}, ["source_id"]),
            "assertion.list": arguments({"entity_id": ID}, ["entity_id"]),
            "evidence.evaluate": arguments(
                {
                    "entity_id": ID,
                    "predicate": {"enum": ["material", "period", "color", "function", "discovery_location"]},
                },
                ["entity_id", "predicate"],
            ),
        }.items():
            self.register(op, "cms.read", schema, partial(self.forward, op, False))
        self.register(
            "document.ingest",
            "cms.edit",
            arguments(
                {
                    "source_id": ID,
                    "filename": {"type": "string", "pattern": "^[^/\\\\]{1,190}\\.(pdf|docx)$"},
                    "content_base64": {"type": "string", "minLength": 1, "maxLength": 14000000},
                },
                ["source_id", "filename", "content_base64"],
            ),
            partial(self.forward, "document.ingest", True),
        )
        self.register(
            "chunk.bind",
            "cms.edit",
            arguments(
                {
                    "chunk_id": ID,
                    "entity_ids": {"type": "array", "items": ID, "minItems": 1, "maxItems": 100, "uniqueItems": True},
                },
                ["chunk_id", "entity_ids"],
            ),
            partial(self.forward, "chunk.bind", True),
        )
        self.register(
            "assertion.create",
            "cms.edit",
            arguments({"payload": SCHEMAS["knowledge/assertion.schema.json"]}, ["payload"]),
            partial(self.edit, "assertion.create"),
        )
        self.register(
            "assertion.review",
            "cms.review",
            arguments(
                {"assertion_id": ID, "review_status": {"enum": ["draft", "approved", "rejected"]}},
                ["assertion_id", "review_status"],
            ),
            partial(self.forward, "assertion.review", True),
        )
        self.register(
            "source.review",
            "cms.review",
            arguments(
                {
                    "payload": SCHEMAS["knowledge/source.schema.json"],
                    "expected": SCHEMAS["knowledge/source.schema.json"],
                },
                ["payload", "expected"],
            ),
            self.review_source,
        )
        self.register(
            "question.add",
            "cms.edit",
            arguments({"record": SCHEMAS["cms/question.schema.json"]}, ["record"]),
            self.questions.add,
        )
        self.register("question.list", "cms.read", PAGING, self.questions.list)
        self.register("gap.list", "cms.read", PAGING, partial(self.questions.list, gaps=True))
        self.register("ux.report", "cms.read", arguments({}, []), self.ux_report)
        self.register(
            "ux.import",
            "cms.edit",
            arguments(
                {
                    "events": {
                        "type": "array",
                        "maxItems": 10000,
                        "minItems": 1,
                        "items": SCHEMAS["analytics/event.schema.json"],
                    },
                    "mode": {"enum": ["synthetic", "operator-observed"]},
                },
                ["events", "mode"],
            ),
            self.import_events,
        )
        self.register(
            "conversation.replay", "cms.read", arguments({"session_id": ID}, ["session_id"]), self.replay_session
        )
        self.register("device.list", "cms.read", arguments({}, []), self.devices.list)
        self.register("release.get", "cms.read", arguments({}, []), lambda: copy.deepcopy(self.release))
        self.register(
            "device.heartbeat",
            "cms.heartbeat",
            arguments(
                {"device_id": ID, "state": {"enum": ["ready", "busy", "error"]}, "release_id": ID},
                ["device_id", "state", "release_id"],
            ),
            self.devices.heartbeat,
        )

    def register(self, name, permission, schema, handler):
        self.tools.register(name, permission, schema, lambda **kwargs: handler(**kwargs), REGISTRY)

    def execute(self, operation: str, payload: dict, principal: Principal):
        if operation == "device.heartbeat" and principal.subject != "device:" + str(payload.get("device_id")):
            raise ToolError("device_scope_mismatch", 403)
        try:
            return self.tools.execute(operation, payload, principal)
        except (AgentError, ValueError) as exc:
            raise ToolError("invalid_evaluation_events", 422) from exc

    def forward(self, operation: str, write: bool, **payload):
        return (self.writer if write else self.reader).call(operation, payload)

    def edit(self, operation: str, payload: dict, identifier: str | None = None, expected: dict | None = None):
        if operation.startswith(("source.", "assertion.")) and payload["review_status"] != "draft":
            raise ToolError("draft_required_use_review", 403)
        with self._edit_lock:
            if identifier is not None:
                current = self.reader.call(operation.split(".")[0] + ".get", {"identifier": identifier})
                if current != expected:
                    raise ToolError("edit_conflict_reload", 409)
            args = {"payload": payload, **({"identifier": identifier} if identifier is not None else {})}
            return self.writer.call(operation, args)

    def review_source(self, payload: dict, expected: dict):
        with self._edit_lock:
            identifier = payload["source_id"]
            current = self.reader.call("source.get", {"identifier": identifier})
            if current != expected:
                raise ToolError("edit_conflict_reload", 409)
            # Review changes only status/version, never silently edits the evidence source.
            if {k: v for k, v in payload.items() if k not in ("review_status", "version")} != {
                k: v for k, v in current.items() if k not in ("review_status", "version")
            }:
                raise ToolError("review_cannot_edit_source", 422)
            return self.writer.call("source.replace", {"identifier": identifier, "payload": payload})

    def replay_session(self, session_id: str):
        return {
            "session_id": session_id,
            "timeline": replay([e for e in self.events() if e["session_id"] == session_id]),
            "execution": False,
        }

    def import_events(self, events: list[dict], mode: str):
        with self._event_lock:
            if self.external_events:
                raise ToolError("external_event_store_read_only", 403)
            if self.data_mode not in ("empty", mode):
                raise ToolError("cohort_mode_conflict", 409)
            combined = self.journal.snapshot() + events
            analyze(combined)
            self.journal.append_many(events)
            self.data_mode = mode
            return {"event_count": len(self.journal.snapshot()), "data_mode": mode}

    def ux_report(self):
        with self._event_lock:
            return {**analyze(self.events()), "data_mode": self.data_mode}
