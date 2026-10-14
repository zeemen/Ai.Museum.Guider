"""Generate additive museum knowledge contracts; existing contracts stay frozen."""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1] / "contracts/knowledge"
ID = {"type": "string", "pattern": "^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$"}
TEXT = {"type": "string", "minLength": 1, "maxLength": 20000, "pattern": "\\S"}
NAMES = {"type": "array", "maxItems": 100, "uniqueItems": True, "items": {**TEXT, "maxLength": 200}}
IDS = {"type": "array", "minItems": 1, "maxItems": 100, "uniqueItems": True, "items": ID}


def obj(props, required):
    return {"type": "object", "additionalProperties": False, "properties": props, "required": required}


schemas = {
    "source": obj(
        {
            "source_id": ID,
            "title": TEXT,
            "source_type": {"enum": ["catalog", "label", "publication", "archive", "document", "demo"]},
            "authority": {"enum": ["A1", "A2", "A3", "A4", "A5", "A6", "A7"]},
            "citation": TEXT,
            "rights": TEXT,
            "review_status": {"enum": ["draft", "approved", "rejected"]},
            "version": {"type": "integer", "minimum": 1},
        },
        ["source_id", "title", "source_type", "authority", "citation", "rights", "review_status", "version"],
    ),
    "entity": obj(
        {
            "entity_id": ID,
            "name": {**TEXT, "maxLength": 200},
            "entity_type": {"enum": ["exhibit", "person", "period", "place", "concept"]},
            "aliases": NAMES,
            "source_ids": IDS,
        },
        ["entity_id", "name", "entity_type", "aliases", "source_ids"],
    ),
    "exhibit": obj(
        {
            "entity_id": ID,
            "museum_id": ID,
            "gallery_id": ID,
            "inventory_number": ID,
            "period": TEXT,
            "materials": {**NAMES, "minItems": 1},
            "description": TEXT,
            "source_ids": IDS,
        },
        [
            "entity_id",
            "museum_id",
            "gallery_id",
            "inventory_number",
            "period",
            "materials",
            "description",
            "source_ids",
        ],
    ),
    "term": obj(
        {
            "term_id": ID,
            "canonical": {**TEXT, "maxLength": 200},
            "aliases": NAMES,
            "pronunciation": {**TEXT, "maxLength": 200},
            "definition": TEXT,
            "source_ids": IDS,
        },
        ["term_id", "canonical", "aliases", "pronunciation", "definition", "source_ids"],
    ),
    "knowledge-pack": obj(
        {
            "pack_id": ID,
            "entity_id": ID,
            "language": {"const": "zh-CN"},
            "version": {"type": "integer", "minimum": 1},
            "identity_short": {**TEXT, "maxLength": 300},
            "explanation_15s": {**TEXT, "maxLength": 500},
            "explanation_45s": {**TEXT, "maxLength": 1500},
            "pronunciation": obj({}, []),
            "asr_aliases": NAMES,
            "source_ids": IDS,
            "review_status": {"enum": ["draft", "approved", "rejected"]},
        },
        [
            "pack_id",
            "entity_id",
            "language",
            "version",
            "identity_short",
            "explanation_15s",
            "explanation_45s",
            "pronunciation",
            "asr_aliases",
            "source_ids",
            "review_status",
        ],
    ),
}
schemas["knowledge-pack"]["properties"]["pronunciation"] = {
    "type": "object",
    "maxProperties": 100,
    "propertyNames": {**TEXT, "maxLength": 200},
    "additionalProperties": {**TEXT, "maxLength": 200},
}
for name, schema in schemas.items():
    schema["$schema"] = "https://json-schema.org/draft/2020-12/schema"
    schema["$id"] = f"https://museum-ai.local/contracts/knowledge/{name}.schema.json"
    (ROOT / f"{name}.schema.json").write_text(json.dumps(schema, ensure_ascii=False, indent=2) + "\n")
bundle = obj(
    {
        plural: {"type": "array", "maxItems": 500, "items": {"$ref": f"{name}.schema.json"}}
        for plural, name in [
            ("sources", "source"),
            ("entities", "entity"),
            ("exhibits", "exhibit"),
            ("terms", "term"),
            ("packs", "knowledge-pack"),
        ]
    },
    ["sources", "entities", "exhibits", "terms", "packs"],
)
bundle["$schema"] = "https://json-schema.org/draft/2020-12/schema"
bundle["$id"] = "https://museum-ai.local/contracts/knowledge/bundle.schema.json"
(ROOT / "bundle.schema.json").write_text(json.dumps(bundle, indent=2) + "\n")
