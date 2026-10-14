"""Generate versioned observation and canonical snapshot contracts."""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "contracts/context"
ID = {"type": "string", "pattern": "^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$"}
NULL_ID = {"anyOf": [ID, {"type": "null"}]}
TIME = {"type": "string", "format": "date-time"}
NULL_TIME = {"anyOf": [TIME, {"type": "null"}]}
TEXT = {"type": "string", "minLength": 1, "maxLength": 2000, "pattern": "\\S"}
CONFIDENCE = {"type": "number", "minimum": 0, "maximum": 1}


def obj(properties, required=None):
    return {
        "type": "object",
        "additionalProperties": False,
        "properties": properties,
        "required": list(properties) if required is None else required,
    }


turn = obj(
    {
        "turn_id": ID,
        "context_snapshot_id": ID,
        "user_text": TEXT,
        "assistant_text": {"type": "string", "maxLength": 4000},
        "entity_id": NULL_ID,
        "timestamp": TIME,
    }
)
binding = obj(
    {
        "terminal_id": ID,
        "museum_id": ID,
        "gallery_id": ID,
        "space_id": ID,
        "version": {"type": "integer", "minimum": 1},
        "default_entity_id": NULL_ID,
    }
)
snapshot = obj(
    {
        "schema": {"const": "museum-context-snapshot/1.0"},
        "snapshot_id": ID,
        "session_id": ID,
        "revision": {"type": "integer", "minimum": 1},
        "captured_at": TIME,
        "valid_until": TIME,
        "resolver_version": {"const": "context-resolver/0.1"},
        "policy_version": {"const": "context-policy/0.1"},
        "terminal_id": ID,
        "space": obj(
            {
                "museum_id": ID,
                "gallery_id": ID,
                "space_id": ID,
                "binding_version": {"type": "integer", "minimum": 1},
                "confidence": {"const": 1.0},
                "source": {"const": "terminal_binding"},
            }
        ),
        "exhibit": obj(
            {
                "entity_id": NULL_ID,
                "previous_entity_id": NULL_ID,
                "previous_expires_at": NULL_TIME,
                "previous_confidence": CONFIDENCE,
                "selected_at": NULL_TIME,
                "expires_at": NULL_TIME,
                "confidence": CONFIDENCE,
                "source": {"enum": ["none", "touch", "explicit_alias", "terminal_default"]},
            }
        ),
        "conversation": obj({"turns": {"type": "array", "maxItems": 8, "items": turn}}),
        "visitor": obj({"language": {"const": "zh-CN"}, "preferences": obj({})}),
        "device": obj({"terminal_id": ID, "status": {"const": "bound"}}),
    }
)
registry = obj(
    {
        "schema": {"const": "museum-terminal-registry/1.0"},
        "bindings": {"type": "array", "maxItems": 1000, "items": binding},
    }
)
for name, schema in (("snapshot", snapshot), ("terminal-registry", registry)):
    schema["$schema"] = "https://json-schema.org/draft/2020-12/schema"
    schema["$id"] = f"https://museum-ai.local/contracts/context/{name}.schema.json"
    (ROOT / f"{name}.schema.json").write_text(json.dumps(schema, ensure_ascii=False, indent=2) + "\n")
