"""A-zone wire contract validation; never converts legacy motion into video clips."""

from __future__ import annotations

from typing import Any

from jsonschema import Draft7Validator, ValidationError

from .contracts import SCHEMAS, AgentError

CANONICAL_SCHEMAS = {
    "agent-request": "agent/agent-request.schema.json",
    "event-envelope": "events/event-envelope.schema.json",
    "interaction-plan": "interaction/interaction-plan.schema.json",
    "agent-response": "canonical/agent-response.schema.json",
    "avatar-command": "canonical/avatar-command.schema.json",
    "speech-segment": "canonical/speech-segment.schema.json",
    "turn-state": "canonical/turn-state.schema.json",
}
LEGACY_FIELDS = frozenset({"gesture", "gaze_target", "emotion", "cues", "bones", "blendshapes"})


def _reject_legacy_fields(value: Any) -> None:
    if isinstance(value, dict):
        if LEGACY_FIELDS.intersection(value):
            raise AgentError("legacy_wire_field")
        for child in value.values():
            _reject_legacy_fields(child)
    elif isinstance(value, list):
        for child in value:
            _reject_legacy_fields(child)


def validate_canonical(name: str, value: dict) -> None:
    """Validate the frozen schema plus nested speech contracts and turn ownership.

    A's object-valued extension slots intentionally stay unchanged in the copies.
    This boundary adds recursive anti-regression checks, including those slots.
    Event payload dispatch belongs to its consumer; an envelope alone proves no
    particular payload type. No legacy service calls this helper implicitly.
    """
    if name not in CANONICAL_SCHEMAS:
        raise AgentError("unknown_wire_contract")
    _reject_legacy_fields(value)
    try:
        Draft7Validator(SCHEMAS[CANONICAL_SCHEMAS[name]]).validate(value)
    except ValidationError as exc:
        raise AgentError("invalid_wire_contract") from exc
    segments = None
    if name == "agent-response":
        segments = value["speech_plan"]["segments"]
    elif name == "interaction-plan":
        segments = value["speech"]["segments"]
    if segments is not None:
        seen = set()
        for segment in segments:
            validate_canonical("speech-segment", segment)
            if segment["turn_id"] != value["turn_id"]:
                raise AgentError("wire_turn_mismatch")
            if segment["segment_id"] in seen:
                raise AgentError("duplicate_wire_segment")
            seen.add(segment["segment_id"])
