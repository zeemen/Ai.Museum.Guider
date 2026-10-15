from __future__ import annotations

import copy
import hashlib
import json
import math
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from museum_tool_gateway.gateway import Principal

from .catalog import ExhibitCatalog
from .contracts import ROOT, ContextError, validate
from .store import ContextStore


def stamp(value: datetime) -> str:
    return value.astimezone(UTC).isoformat(timespec="microseconds")


def date(value: str) -> datetime:
    return datetime.fromisoformat(value)


@dataclass(frozen=True, slots=True)
class ContextSnapshot:
    serialized: str

    def to_dict(self) -> dict:
        return json.loads(self.serialized)


class ContextResolver:
    """Sole canonical context writer. Inputs are observations, never client snapshots."""

    def __init__(
        self,
        store: ContextStore,
        catalog: ExhibitCatalog,
        registry: dict,
        *,
        policy: dict | None = None,
        clock: Callable[[], datetime] | None = None,
    ) -> None:
        validate("terminal-registry", registry)
        ids = [item["terminal_id"] for item in registry["bindings"]]
        if len(set(ids)) != len(ids):
            raise ValueError("Duplicate terminal binding")
        self.bindings = {item["terminal_id"]: copy.deepcopy(item) for item in registry["bindings"]}
        self.policy = copy.deepcopy(policy or json.loads((ROOT / "config/context-policy.json").read_text()))
        if (
            self.policy["version"] != "context-policy/0.1"
            or self.policy["conversation_turns"] != 8
            or not 1 <= self.policy["exhibit_ttl_seconds"] <= self.policy["session_ttl_seconds"]
            or self.policy["snapshot_retention_seconds"] < self.policy["session_ttl_seconds"]
            or not 1 <= self.policy["max_history"] <= 128
            or any(
                not 0 <= self.policy[key] <= 1
                for key in ("touch_confidence", "alias_confidence", "minimum_reference_confidence")
            )
        ):
            raise ValueError("Invalid context policy")
        self.store = store
        self.catalog = catalog
        self.clock = clock or (lambda: datetime.now(UTC))

    @staticmethod
    def transition(
        previous: dict | None,
        event: dict,
        binding: dict,
        policy: dict,
        session_id: str,
        now: datetime,
        snapshot_id: str,
    ) -> dict:
        if previous is None:
            value = {
                "schema": "museum-context-snapshot/1.0",
                "session_id": session_id,
                "revision": 0,
                "resolver_version": "context-resolver/0.1",
                "policy_version": policy["version"],
                "terminal_id": binding["terminal_id"],
                "space": {key: binding[key] for key in ("museum_id", "gallery_id", "space_id")},
                "exhibit": {
                    "entity_id": None,
                    "previous_entity_id": None,
                    "previous_expires_at": None,
                    "previous_confidence": 0.0,
                    "selected_at": None,
                    "expires_at": None,
                    "confidence": 0.0,
                    "source": "none",
                },
                "conversation": {"turns": []},
                "visitor": {"language": "zh-CN", "preferences": {}},
                "device": {"terminal_id": binding["terminal_id"], "status": "bound"},
            }
            value["space"].update(binding_version=binding["version"], confidence=1.0, source="terminal_binding")
        else:
            value = copy.deepcopy(previous)
        exhibit = value["exhibit"]
        if exhibit["previous_expires_at"] and date(exhibit["previous_expires_at"]) <= now:
            exhibit["previous_entity_id"] = None
            exhibit["previous_expires_at"] = None
            exhibit["previous_confidence"] = 0.0
        if exhibit["expires_at"] and date(exhibit["expires_at"]) <= now:
            exhibit.update(entity_id=None, selected_at=None, expires_at=None, confidence=0.0, source="none")
        kind = event["kind"]
        if kind not in ("open", "select", "turn", "expire"):
            raise ContextError("unknown_context_event")
        if kind == "open" and binding["default_entity_id"]:
            event = {"kind": "select", "entity_id": binding["default_entity_id"], "source": "terminal_default"}
            kind = "select"
        if kind == "select":
            if exhibit["entity_id"] and exhibit["entity_id"] != event["entity_id"]:
                exhibit["previous_entity_id"] = exhibit["entity_id"]
                exhibit["previous_expires_at"] = exhibit["expires_at"]
                exhibit["previous_confidence"] = exhibit["confidence"]
            exhibit.update(
                entity_id=event["entity_id"],
                selected_at=stamp(now),
                expires_at=stamp(now + timedelta(seconds=policy["exhibit_ttl_seconds"])),
                source=event["source"],
                confidence=policy["alias_confidence"]
                if event["source"] == "explicit_alias"
                else policy["touch_confidence"],
            )
        elif kind == "turn":
            value["conversation"]["turns"] = [*value["conversation"]["turns"], event["turn"]][
                -policy["conversation_turns"] :
            ]
        value["revision"] += 1
        value["snapshot_id"] = snapshot_id
        value["captured_at"] = stamp(now)
        if kind != "expire":
            value["valid_until"] = stamp(now + timedelta(seconds=policy["session_ttl_seconds"]))
        validate("snapshot", value)
        return value

    def own(self, owner_id: str, principal: Principal) -> None:
        if principal.subject != owner_id and "context.read.all" not in principal.permissions:
            raise ContextError("session_not_owned", 403)

    def load(self, session_id: str, principal: Principal) -> dict:
        state = self.store.load(session_id)
        if state is None:
            raise ContextError("session_not_found_or_expired", 404)
        self.own(state["owner_id"], principal)
        if date(state["snapshot"]["valid_until"]) <= self.clock():
            raise ContextError("session_not_found_or_expired", 404)
        return state

    def check_exhibit(self, entity_id: str, binding: dict) -> None:
        exhibit = self.catalog.exhibit(entity_id)
        if exhibit["museum_id"] != binding["museum_id"] or exhibit["gallery_id"] != binding["gallery_id"]:
            raise ContextError("exhibit_outside_terminal_gallery", 409)

    def publish(
        self, state: dict, event: dict, expected_revision: int, now: datetime, previous: dict | None = None
    ) -> dict:
        previous = previous or state.get("snapshot")
        if (previous["revision"] if previous else 0) != expected_revision:
            raise ContextError("context_revision_conflict", 409)
        snapshot = self.transition(
            previous, event, state["binding"], state["policy"], state["session_id"], now, str(uuid4())
        )
        new_state = {**state, "snapshot": snapshot, "revision": snapshot["revision"]}
        record = {
            "snapshot": snapshot,
            "previous": previous,
            "event": event,
            "binding": state["binding"],
            "policy": state["policy"],
            "owner_id": state["owner_id"],
        }
        ttl = max(1, math.ceil((date(snapshot["valid_until"]) - now).total_seconds()))
        if not self.store.commit(state["session_id"], expected_revision, new_state, record, ttl):
            raise ContextError("context_revision_conflict", 409)
        return ContextSnapshot(json.dumps(snapshot, ensure_ascii=False)).to_dict()

    def open(self, terminal_id: str, principal: Principal) -> dict:
        if f"terminal:{terminal_id}" not in principal.permissions:
            raise ContextError("terminal_not_allowed", 403)
        binding = self.bindings.get(terminal_id)
        if binding is None:
            raise ContextError("terminal_not_registered", 404)
        if binding["default_entity_id"]:
            self.check_exhibit(binding["default_entity_id"], binding)
        state = {
            "session_id": str(uuid4()),
            "owner_id": principal.subject,
            "binding": copy.deepcopy(binding),
            "policy": copy.deepcopy(self.policy),
            "seen_turns": {},
        }
        return self.publish(state, {"kind": "open"}, 0, self.clock())

    def get(self, session_id: str, principal: Principal) -> dict:
        for _ in range(3):
            state = self.load(session_id, principal)
            exhibit = state["snapshot"]["exhibit"]
            now = self.clock()
            expired = any(
                exhibit[field] and date(exhibit[field]) <= now for field in ("expires_at", "previous_expires_at")
            )
            if not expired:
                return ContextSnapshot(json.dumps(state["snapshot"], ensure_ascii=False)).to_dict()
            try:
                return self.publish(state, {"kind": "expire"}, state["revision"], now)
            except ContextError as exc:
                if exc.code != "context_revision_conflict":
                    raise
        raise ContextError("context_revision_conflict", 409)

    def select(self, session_id: str, entity_id: str, expected_revision: int, principal: Principal) -> dict:
        state = self.load(session_id, principal)
        self.check_exhibit(entity_id, state["binding"])
        return self.publish(
            state, {"kind": "select", "entity_id": entity_id, "source": "touch"}, expected_revision, self.clock()
        )

    def scoped_aliases(self, label: str, binding: dict) -> list[str]:
        result = []
        for identifier in self.catalog.aliases(label, binding["museum_id"]):
            try:
                self.check_exhibit(identifier, binding)
                result.append(identifier)
            except ContextError as exc:
                if exc.code != "exhibit_outside_terminal_gallery":
                    raise
        return sorted(set(result))

    def select_alias(self, session_id: str, label: str, expected_revision: int, principal: Principal) -> dict:
        state = self.load(session_id, principal)
        candidates = self.scoped_aliases(label, state["binding"])
        if len(candidates) != 1:
            return {"status": "ambiguous" if candidates else "unknown", "entity_ids": candidates, "snapshot": None}
        snapshot = self.publish(
            state,
            {"kind": "select", "entity_id": candidates[0], "source": "explicit_alias"},
            expected_revision,
            self.clock(),
        )
        return {"status": "resolved", "entity_ids": candidates, "snapshot": snapshot}

    def snapshot(self, session_id: str, snapshot_id: str, principal: Principal) -> dict:
        for record in self.store.history(session_id):
            self.own(record["owner_id"], principal)
            if record["snapshot"]["snapshot_id"] == snapshot_id:
                return ContextSnapshot(json.dumps(record["snapshot"], ensure_ascii=False)).to_dict()
        raise ContextError("snapshot_not_found_or_pruned", 404)

    def append_turn(
        self,
        session_id: str,
        turn_id: str,
        context_snapshot_id: str,
        user_text: str,
        assistant_text: str,
        expected_revision: int,
        principal: Principal,
    ) -> dict:
        state = self.load(session_id, principal)
        signature = hashlib.sha256(
            json.dumps([context_snapshot_id, user_text, assistant_text], ensure_ascii=False).encode()
        ).hexdigest()
        previous_signature = state["seen_turns"].get(turn_id)
        if previous_signature is not None:
            if previous_signature != signature:
                raise ContextError("turn_id_conflict", 409)
            return ContextSnapshot(json.dumps(state["snapshot"], ensure_ascii=False)).to_dict()
        if len(state["seen_turns"]) >= 2048:
            raise ContextError("session_turn_limit", 413)
        historical = self.snapshot(session_id, context_snapshot_id, principal)
        now = self.clock()
        turn = {
            "turn_id": turn_id,
            "context_snapshot_id": context_snapshot_id,
            "user_text": user_text,
            "assistant_text": assistant_text,
            "entity_id": historical["exhibit"]["entity_id"]
            if historical["exhibit"]["confidence"] >= state["policy"]["minimum_reference_confidence"]
            else None,
            "timestamp": stamp(now),
        }
        state["seen_turns"][turn_id] = signature
        return self.publish(
            state, {"kind": "turn", "turn": turn, "context_snapshot_id": context_snapshot_id}, expected_revision, now
        )

    def reference(self, session_id: str, text: str, principal: Principal) -> dict:
        snapshot = self.get(session_id, principal)
        state = self.load(session_id, principal)
        return self.resolve_reference(snapshot, state, text)

    def reference_at(self, session_id: str, snapshot_id: str, text: str, principal: Principal) -> dict:
        state = self.load(session_id, principal)
        snapshot = self.snapshot(session_id, snapshot_id, principal)
        return self.resolve_reference(snapshot, state, text)

    def resolve_reference(self, snapshot: dict, state: dict, text: str) -> dict:
        exhibit = copy.deepcopy(snapshot["exhibit"])
        now = self.clock()
        if exhibit["expires_at"] and date(exhibit["expires_at"]) <= now:
            exhibit["entity_id"] = None
        if exhibit["previous_expires_at"] and date(exhibit["previous_expires_at"]) <= now:
            exhibit["previous_entity_id"] = None
        normalized = unicodedata.normalize("NFKC", text).strip()
        previous = any(word in normalized for word in ("刚才那个", "刚才那件"))
        current = any(
            word in normalized for word in ("它", "这个", "这件", "这是什么", "那后来呢")
        ) or normalized.rstrip("？！?!。") in ("为什么", "为什么呢", "那为什么")
        if previous or current:
            ids = []
            if (
                previous
                and exhibit["previous_entity_id"]
                and exhibit["previous_confidence"] >= state["policy"]["minimum_reference_confidence"]
            ):
                ids.append(exhibit["previous_entity_id"])
            if (
                current
                and exhibit["entity_id"]
                and exhibit["confidence"] >= state["policy"]["minimum_reference_confidence"]
            ):
                ids.insert(0, exhibit["entity_id"])
            required = int(previous) + int(current)
            status = "resolved" if len(ids) == required else "unknown"
            return {
                "status": status,
                "entity_ids": list(dict.fromkeys(ids)) if status == "resolved" else [],
                "snapshot_id": snapshot["snapshot_id"],
            }
        candidates = self.scoped_aliases(normalized, state["binding"])
        return {
            "status": "resolved" if len(candidates) == 1 else "ambiguous" if candidates else "unknown",
            "entity_ids": candidates,
            "snapshot_id": snapshot["snapshot_id"],
        }

    def replay(self, session_id: str, principal: Principal) -> dict:
        records = self.store.history(session_id)
        if not records:
            raise ContextError("history_not_found_or_expired", 404)
        first = records[0]
        self.own(first["owner_id"], principal)
        previous = first["previous"]
        snapshots = []
        for record in records:
            snapshot = record["snapshot"]
            rebuilt = self.transition(
                previous,
                record["event"],
                record["binding"],
                record["policy"],
                session_id,
                date(snapshot["captured_at"]),
                snapshot["snapshot_id"],
            )
            if rebuilt != snapshot or record["previous"] != previous:
                raise ContextError("context_replay_mismatch", 409)
            snapshots.append(snapshot["snapshot_id"])
            previous = rebuilt
        return {
            "verified": True,
            "snapshot_ids": snapshots,
            "count": len(snapshots),
            "anchored_revision": first["snapshot"]["revision"] - 1,
        }
