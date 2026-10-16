"""Versioned payload schemas extend, without changing, the frozen envelope."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).resolve().parents[3]
ENVELOPE = Draft202012Validator(
    json.loads((ROOT / "contracts/legacy/realtime-event-envelope.schema.json").read_text()),
    format_checker=FormatChecker(),
)
PAYLOAD = Draft202012Validator(json.loads((ROOT / "contracts/events/realtime-payload.schema.json").read_text()))


def event(name: str, session_id: str, **payload: object) -> dict:
    value = {
        "schema": "museum-event/1.0",
        "event": name,
        "event_id": str(uuid4()),
        "timestamp": datetime.now(UTC).isoformat(),
        "session_id": session_id,
        "source": "museum-realtime",
        "payload": payload,
    }
    validate(value)
    return value


def validate(value: dict) -> None:
    ENVELOPE.validate(value)
    PAYLOAD.validate({"event": value["event"], "payload": value["payload"]})
