"""Cross-zone parity and defense against legacy motion leaking through open slots."""

import copy
import json
from pathlib import Path

import pytest
from jsonschema.validators import validator_for
from museum_agent.canonical import CANONICAL_SCHEMAS, validate_canonical
from museum_agent.contracts import SCHEMAS, AgentError

ROOT = Path(__file__).resolve().parents[2]
AUTHORITY = ROOT.parents[1] / "museum-realtime" / "contracts"


@pytest.mark.parametrize("name", CANONICAL_SCHEMAS)
def test_authoritative_schema_parity(name):
    # In a standalone B checkout, fail explicitly: parity requires the A checkout.
    assert json.loads((AUTHORITY / f"{name}.schema.json").read_text()) == SCHEMAS[CANONICAL_SCHEMAS[name]]


def plan():
    return {
        "interaction_id": "INT-001",
        "trace_id": "trace-1",
        "turn_id": 1,
        "turn": {"mode": "respond", "barge_in": True},
        "speech": {
            "segments": [
                {"segment_id": "SEG-01", "turn_id": 1, "text": "你好", "priority": "answer", "streaming": True}
            ],
            "speed": 1,
            "pause_profile": "natural",
        },
        "avatar": {"emotion_tag": "neutral", "gaze_variant": "look_visitor", "clips": [], "camera_direction": "front"},
        "ui": {"subtitle": True, "media": []},
        "timing": [],
    }


def test_valid_video_plan_without_invented_clip():
    validate_canonical("interaction-plan", plan())


@pytest.mark.parametrize("field", ["gesture", "emotion", "gaze_target", "bones", "blendshapes", "cues"])
@pytest.mark.parametrize("slot", ["avatar", "segment", "media"])
def test_legacy_fields_rejected_even_inside_open_slots(field, slot):
    value = plan()
    target = {"avatar": value["avatar"], "segment": value["speech"]["segments"][0], "media": {}}[slot]
    if slot == "media":
        value["ui"]["media"].append(target)
    target[field] = "legacy"
    with pytest.raises(AgentError, match="legacy_wire_field"):
        validate_canonical("interaction-plan", value)


def test_nested_speech_schema_and_turn_are_enforced():
    value = plan()
    value["speech"]["segments"][0]["turn_id"] = 2
    with pytest.raises(AgentError, match="wire_turn_mismatch"):
        validate_canonical("interaction-plan", value)
    value["speech"]["segments"][0]["turn_id"] = 1
    value["speech"]["segments"].append(copy.deepcopy(value["speech"]["segments"][0]))
    with pytest.raises(AgentError, match="duplicate_wire_segment"):
        validate_canonical("interaction-plan", value)
    value["speech"]["segments"] = [{}]
    with pytest.raises(AgentError, match="invalid_wire_contract"):
        validate_canonical("interaction-plan", value)


@pytest.mark.parametrize("missing", ["turn_id", "seq"])
def test_envelope_requires_turn_sequence(missing):
    envelope = {
        "event_id": "EVT-12345678-0001",
        "trace_id": "trace-1",
        "session_id": "session-1",
        "turn_id": 1,
        "seq": 0,
        "type": "agent.request",
        "ts": "2026-10-15T00:00:00Z",
        "source": "system",
        "payload": {},
    }
    validate_canonical("event-envelope", envelope)
    del envelope[missing]
    with pytest.raises(AgentError, match="invalid_wire_contract"):
        validate_canonical("event-envelope", envelope)


def test_legacy_definitions_have_distinct_identity_and_do_not_pass_wire_contracts():
    identities = [schema["$id"] for schema in SCHEMAS.values() if "$id" in schema]
    assert len(identities) == len(set(identities))
    legacy = SCHEMAS["legacy/interaction-plan-3d.schema.json"]
    assert "cues" in legacy["required"]
    assert "cues" not in SCHEMAS[CANONICAL_SCHEMAS["interaction-plan"]]["properties"]
    for schema in SCHEMAS.values():
        validator_for(schema).check_schema(schema)


def response():
    value = plan()
    return {
        "request_id": "request-1",
        "trace_id": value["trace_id"],
        "turn_id": value["turn_id"],
        "status": "unknown",
        "speech_plan": {"segments": value["speech"]["segments"], "streaming": True},
        "avatar_plan": {
            "clip_id": None,
            "emotion_tag": "neutral",
            "gaze_variant": "look_visitor",
            "camera_direction": "front",
        },
    }


def test_response_requires_nested_segment_contract():
    value = response()
    validate_canonical("agent-response", value)
    value["speech_plan"]["segments"][0]["priority"] = "unsupported"
    with pytest.raises(AgentError, match="invalid_wire_contract"):
        validate_canonical("agent-response", value)


def test_response_rejects_foreign_turn():
    value = response()
    value["speech_plan"]["segments"][0]["turn_id"] = 2
    with pytest.raises(AgentError, match="wire_turn_mismatch"):
        validate_canonical("agent-response", value)


def test_snapshot_request_cannot_be_mislabelled_as_canonical():
    value = {
        "schema": "museum-agent-request/1.0",
        "request_id": "request-1",
        "session_id": "session-1",
        "context_snapshot_id": "snapshot-1",
        "input": {"type": "text", "text": "你好", "language": "zh-CN"},
    }
    validate = validator_for(SCHEMAS["legacy/agent-request-snapshot.schema.json"])
    validate(SCHEMAS["legacy/agent-request-snapshot.schema.json"]).validate(value)
    with pytest.raises(AgentError, match="invalid_wire_contract"):
        validate_canonical("agent-request", value)
