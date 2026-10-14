"""Build the additive event payload contract deterministically."""

import json
from pathlib import Path

string = {"type": "string", "minLength": 1}
turn = {"turn_id": string}
variants = {
    "user.text": {"text": {**string, "maxLength": 2000}},
    "audio.frame": {"pcm": {**string, "maxLength": 12800}},
    "user.voice_started": {},
    "conversation.stop": {},
    "playback.stopped": turn,
    "avatar.state": {"state": {"enum": ["IDLE", "LISTENING", "THINKING", "SPEAKING", "INTERRUPTED"]}},
    "turn.state": {
        "state": {
            "enum": [
                "NO_SPEECH",
                "USER_STARTING",
                "USER_SPEAKING",
                "USER_PAUSING",
                "USER_FINISHED",
                "AI_SPEAKING",
                "USER_BARGE_IN",
            ]
        }
    },
    "asr.partial": {**turn, "text": string},
    "asr.final": {**turn, "text": string},
    "speech.segment": {
        **turn,
        "segment_id": string,
        "text": string,
        "priority": {"enum": ["answer", "explanation"]},
        "pause_after_ms": {"type": "integer", "minimum": 0, "maximum": 5000},
    },
    "speech.audio": {
        **turn,
        "segment_id": string,
        "pcm": string,
        "sample_rate": {"const": 16000},
        "encoding": {"const": "pcm_s16le"},
    },
    "speech.finished": turn,
    "speech.cancelled": turn,
    "session.ready": {"mode": {"const": "mock"}},
    "session.metrics": {"metrics": {"type": "object"}},
    "error": {"code": string},
}
schema = {
    "$schema": "https://json-schema.org/draft/2020-12/schema",
    "title": "Realtime event payloads v1",
    "oneOf": [
        {
            "type": "object",
            "additionalProperties": False,
            "required": ["event", "payload"],
            "properties": {
                "event": {"const": name},
                "payload": {
                    "type": "object",
                    "additionalProperties": False,
                    "required": list(props),
                    "properties": props,
                },
            },
        }
        for name, props in variants.items()
    ],
}
(Path(__file__).resolve().parents[1] / "contracts/events/realtime-payload.schema.json").write_text(
    json.dumps(schema, indent=2) + "\n"
)
