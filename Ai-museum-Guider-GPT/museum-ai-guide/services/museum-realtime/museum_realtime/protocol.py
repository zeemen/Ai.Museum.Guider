"""A-zone event envelope construction.

Every frame leaving this service is validated against the frozen envelope in
``contracts/events/event-envelope.schema.json``. The legacy envelope is no longer
emitted: it carried no ``turn_id``/``seq`` and used a free-form ``event`` name, which
made out-of-order and replay acceptance impossible to state.

``turn_id``/``seq`` are not generated here. They come from ``sequencing.TurnSequencer``
so a single owner decides ordering; this module only refuses values that would break
the contract.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime
from pathlib import Path
from uuid import uuid4

from jsonschema import Draft202012Validator, FormatChecker

ROOT = Path(__file__).resolve().parents[3]
ENVELOPE = Draft202012Validator(
    json.loads((ROOT / "contracts/events/event-envelope.schema.json").read_text()),
    format_checker=FormatChecker(),
)
PAYLOAD = Draft202012Validator(json.loads((ROOT / "contracts/events/realtime-payload.schema.json").read_text()))

SOURCES = frozenset({"client", "asr", "agent", "tts", "avatar", "knowledge", "ui", "system"})


def event(
    name: str,
    session_id: str,
    *,
    turn_id: int,
    seq: int,
    trace_id: str | None = None,
    source: str = "agent",
    **payload: object,
) -> dict:
    if type(turn_id) is not int or turn_id < 0:
        raise ValueError("turn_id must be a non-negative integer from TurnSequencer")
    if type(seq) is not int or not 1 <= seq <= 9999:
        raise ValueError("seq must be a positive integer below 10000 from TurnSequencer")
    if source not in SOURCES:
        raise ValueError(f"source must be one of {sorted(SOURCES)}")
    if not name or "." not in name:
        raise ValueError("event type must be namespaced as '<namespace>.<action>'")
    value = {
        "event_id": f"EVT-{uuid4().hex[:8]}-{seq % 10000:04d}",
        "trace_id": trace_id or f"TRC-{uuid4().hex[:12]}",
        "session_id": session_id,
        "turn_id": turn_id,
        "seq": seq,
        "type": name,
        "ts": datetime.now(UTC).isoformat(timespec="milliseconds"),
        "source": source,
        "payload": payload,
    }
    validate(value)
    return value


def validate(value: dict) -> None:
    ENVELOPE.validate(value)
    PAYLOAD.validate({"event": value["type"], "payload": value["payload"]})
