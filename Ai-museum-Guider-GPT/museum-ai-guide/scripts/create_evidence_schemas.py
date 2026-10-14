"""Additive assertion, provenance and answer plan contracts."""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ID = {"type": "string", "pattern": "^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$"}
TEXT = {"type": "string", "minLength": 1, "maxLength": 2000, "pattern": "\\S"}
PREDICATE = {"enum": ["material", "period", "color", "function", "discovery_location"]}
STATES = {"enum": ["CONFIRMED", "PARTIAL", "INFERRED", "UNKNOWN", "CONFLICT"]}


def obj(properties, required=None):
    return {
        "type": "object",
        "additionalProperties": False,
        "properties": properties,
        "required": list(properties) if required is None else required,
    }


assertion = obj(
    {
        "assertion_id": ID,
        "entity_id": ID,
        "predicate": PREDICATE,
        "value": {**TEXT, "maxLength": 500},
        "source_id": ID,
        "source_version": {"type": "integer", "minimum": 1},
        "chunk_id": ID,
        "quote": TEXT,
        "relation": {"enum": ["direct", "inferred"]},
        "review_status": {"enum": ["draft", "approved", "rejected"]},
    }
)
link = obj({"dataset_id": ID, "document_id": ID, "remote_chunk_id": ID, "chunk_id": ID})
plan = obj(
    {
        "schema": {"const": "museum-answer-plan/1.0"},
        "question": TEXT,
        "entity_id": ID,
        "focus": PREDICATE,
        "direct_answer": {"type": ["string", "null"]},
        "facts": {
            "type": "array",
            "maxItems": 1,
            "items": obj(
                {"predicate": PREDICATE, "value": TEXT, "evidence_ids": {"type": "array", "minItems": 1, "items": ID}}
            ),
        },
        "evidence": obj(
            {
                "status": STATES,
                "evidence_ids": {"type": "array", "uniqueItems": True, "items": ID},
                "support_score": {"type": "number", "minimum": 0, "maximum": 1},
                "policy_version": TEXT,
            }
        ),
        "fallback": {"type": ["string", "null"]},
        "max_duration_ms": {"type": "integer", "minimum": 1000, "maximum": 45000},
        "avoid_topics": {"type": "array", "items": PREDICATE, "uniqueItems": True},
    }
)
plan["allOf"] = [
    {
        "if": {"properties": {"evidence": {"properties": {"status": {"not": {"const": "CONFIRMED"}}}}}},
        "then": {"properties": {"direct_answer": {"type": "null"}, "facts": {"maxItems": 0}, "fallback": TEXT}},
        "else": {"properties": {"direct_answer": TEXT, "facts": {"minItems": 1}, "fallback": {"type": "null"}}},
    }
]
for name, value, folder in (
    ("assertion", assertion, "knowledge"),
    ("ragflow-link", link, "knowledge"),
    ("answer-plan", plan, "agent"),
):
    value["$schema"] = "https://json-schema.org/draft/2020-12/schema"
    value["$id"] = f"https://museum-ai.local/contracts/{folder}/{name}.schema.json"
    (ROOT / "contracts" / folder / f"{name}.schema.json").write_text(
        json.dumps(value, ensure_ascii=False, indent=2) + "\n"
    )
