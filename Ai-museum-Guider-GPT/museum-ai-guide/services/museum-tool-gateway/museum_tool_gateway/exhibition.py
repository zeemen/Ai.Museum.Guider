"""Versioned exhibition catalogue and read tools; no knowledge retrieval or device execution."""

from __future__ import annotations

import copy
import heapq
import json
import threading
import unicodedata
from datetime import UTC, datetime
from pathlib import Path

from jsonschema import Draft202012Validator, FormatChecker
from sqlalchemy import JSON, Column, Integer, MetaData, Table, select, update
from sqlalchemy.exc import SQLAlchemyError

from .gateway import Principal, ToolError, ToolGateway

ROOT = Path(__file__).resolve().parents[3]
SCHEMA = json.loads((ROOT / "contracts/exhibition/registry.schema.json").read_text())
VALIDATOR = Draft202012Validator(SCHEMA, format_checker=FormatChecker())
METADATA = MetaData()
CATALOGUE = Table(
    "exhibition_catalogue_v1",
    METADATA,
    Column("id", Integer, primary_key=True),
    Column("revision", Integer, nullable=False),
    Column("registry", JSON, nullable=True),
)
ID = {"type": "string", "pattern": "^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$"}


def validate_registry(registry):
    from jsonschema import ValidationError

    try:
        VALIDATOR.validate(registry)
    except ValidationError as exc:
        raise ToolError("invalid_exhibition_registry", 422) from exc
    for collection, identifier in (
        ("pois", "poi_id"),
        ("edges", "edge_id"),
        ("terminals", "terminal_id"),
        ("media", "media_id"),
    ):
        ids = [item[identifier] for item in registry[collection]]
        if len(ids) != len(set(ids)):
            raise ToolError("duplicate_exhibition_id", 422)
    pois = {p["poi_id"]: p for p in registry["pois"]}

    def same_scope(item, poi_id):
        poi = pois.get(poi_id)
        return poi and all(item[key] == poi[key] for key in ("museum_id", "gallery_id"))

    for poi in pois.values():
        if (poi["kind"] == "exhibit") != (poi["entity_id"] is not None):
            raise ToolError("invalid_poi_entity", 422)
    for edge in registry["edges"]:
        if edge["from_poi_id"] == edge["to_poi_id"] or not all(
            same_scope(edge, edge[key]) for key in ("from_poi_id", "to_poi_id")
        ):
            raise ToolError("invalid_route_edge", 422)
    for terminal in registry["terminals"]:
        if not same_scope(terminal, terminal["origin_poi_id"]):
            raise ToolError("invalid_terminal_origin", 422)
    for media in registry["media"]:
        try:
            expiry = datetime.fromisoformat(media["license_expires_at"])
            if expiry.utcoffset() is None:
                raise ValueError("timezone required")
        except ValueError as exc:
            raise ToolError("invalid_media_license_date", 422) from exc
        if not any(p["entity_id"] == media["entity_id"] and same_scope(media, p["poi_id"]) for p in pois.values()):
            raise ToolError("invalid_media_entity", 422)


def migrate(engine):
    """Explicit V1 initialization, never called implicitly by the Agent server."""
    METADATA.create_all(engine)
    with engine.begin() as connection:
        if connection.execute(select(CATALOGUE.c.id).where(CATALOGUE.c.id == 1)).scalar() is None:
            connection.execute(CATALOGUE.insert().values(id=1, revision=0, registry=None))


class SQLCatalogueStore:
    def __init__(self, engine):
        self.engine = engine

    def read(self):
        try:
            with self.engine.connect() as connection:
                row = connection.execute(select(CATALOGUE).where(CATALOGUE.c.id == 1)).mappings().one()
        except SQLAlchemyError as exc:
            raise ToolError("exhibition_storage_unavailable", 503) from exc
        if row["registry"] is None:
            raise ToolError("exhibition_catalogue_not_published", 503)
        return {"revision": row["revision"], "registry": copy.deepcopy(row["registry"])}

    def publish(self, registry, expected_revision):
        try:
            with self.engine.begin() as connection:
                result = connection.execute(
                    update(CATALOGUE)
                    .where(CATALOGUE.c.id == 1, CATALOGUE.c.revision == expected_revision)
                    .values(revision=expected_revision + 1, registry=copy.deepcopy(registry))
                )
                if result.rowcount != 1:
                    raise ToolError("exhibition_revision_conflict", 409)
        except SQLAlchemyError as exc:
            raise ToolError("exhibition_storage_unavailable", 503) from exc
        return {"revision": expected_revision + 1}


class MemoryCatalogueStore:
    def __init__(self, registry):
        validate_registry(registry)
        self.value = {"revision": 1, "registry": copy.deepcopy(registry)}
        self.lock = threading.RLock()

    def read(self):
        with self.lock:
            return copy.deepcopy(self.value)

    def publish(self, registry, expected_revision):
        with self.lock:
            if self.value["revision"] != expected_revision:
                raise ToolError("exhibition_revision_conflict", 409)
            self.value = {"revision": expected_revision + 1, "registry": copy.deepcopy(registry)}
            return {"revision": self.value["revision"]}


class ExhibitionGateway:
    def __init__(self, store, *, clock=None):
        self.store, self.clock = store, clock or (lambda: datetime.now(UTC))
        self.gateway = ToolGateway()
        scoped = {"museum_id": ID, "gallery_id": ID}

        def register(name, permission, properties, handler):
            self.gateway.register(
                name,
                permission,
                {
                    "type": "object",
                    "additionalProperties": False,
                    "properties": properties,
                    "required": list(properties),
                },
                handler,
            )

        register(
            "catalogue.publish",
            "exhibition.curate",
            {"registry": SCHEMA, "expected_revision": {"type": "integer", "minimum": 0}},
            self.publish,
        )
        register("catalogue.get", "exhibition.curate", {}, self.store.read)
        register(
            "poi.resolve",
            "exhibition.read",
            {**scoped, "text": {"type": "string", "minLength": 1, "maxLength": 2000}},
            self.resolve,
        )
        register("poi.list", "exhibition.read", scoped, self.pois)
        register(
            "facility.query",
            "facility.read",
            {**scoped, "kind": {"enum": ["restroom", "exit", "service_desk"]}},
            self.facility,
        )
        register(
            "route.plan",
            "exhibition.read",
            {**scoped, "terminal_id": ID, "to_poi_id": ID, "accessible_only": {"type": "boolean"}},
            self.route,
        )
        register("media.list", "media.read", {**scoped, "entity_id": ID, "kind": {"const": "photo"}}, self.media)
        register("media.authorize", "device.show", {**scoped, "entity_id": ID, "media_id": ID}, self.authorize)

    def execute(self, operation, payload, principal: Principal):
        if (
            operation == "route.plan"
            and isinstance(payload, dict)
            and isinstance(payload.get("terminal_id"), str)
            and principal.subject != "terminal:" + payload["terminal_id"]
            and "exhibition.curate" not in principal.permissions
        ):
            raise ToolError("route_terminal_not_allowed", 403)
        return self.gateway.execute(operation, payload, principal)

    def publish(self, registry, expected_revision):
        validate_registry(registry)
        return self.store.publish(registry, expected_revision)

    def scoped(self, museum_id, gallery_id, collection):
        snapshot = self.store.read()
        registry = snapshot["registry"]
        items = [
            copy.deepcopy(p)
            for p in registry[collection]
            if p["museum_id"] == museum_id and p["gallery_id"] == gallery_id and p.get("approved", True)
        ]
        return {"items": items, "demo": registry["demo"], "revision": snapshot["revision"]}

    def pois(self, museum_id, gallery_id):
        return self.scoped(museum_id, gallery_id, "pois")

    def resolve(self, museum_id, gallery_id, text):
        result = self.pois(museum_id, gallery_id)
        normalize = lambda value: unicodedata.normalize("NFKC", value).strip()
        text = normalize(text)
        exact = [p for p in result["items"] if text in [normalize(v) for v in [p["label"], *p["aliases"]]]]
        matches = exact or [
            p for p in result["items"] if any(normalize(v) in text for v in [p["label"], *p["aliases"]])
        ]
        return {
            **result,
            "status": "resolved" if len(matches) == 1 else "ambiguous" if matches else "unknown",
            "items": matches,
        }

    def facility(self, museum_id, gallery_id, kind):
        result = self.pois(museum_id, gallery_id)
        result["items"] = [
            {**p, "facility_id": p["poi_id"], "answer": p["label"]} for p in result["items"] if p["kind"] == kind
        ]
        return result

    def route(self, museum_id, gallery_id, terminal_id, to_poi_id, accessible_only):
        # Read one atomic catalogue snapshot for all route references.
        snapshot = self.store.read()
        registry = snapshot["registry"]
        scoped = lambda item: item["museum_id"] == museum_id and item["gallery_id"] == gallery_id
        pois = {p["poi_id"]: p for p in registry["pois"] if scoped(p) and p["approved"]}
        terminal = next((t for t in registry["terminals"] if t["terminal_id"] == terminal_id and scoped(t)), None)
        if terminal is None or terminal["origin_poi_id"] not in pois or to_poi_id not in pois:
            raise ToolError("route_scope_not_found", 404)
        visited = set()
        edges = sorted(
            (
                e
                for e in registry["edges"]
                if scoped(e)
                and e["approved"]
                and (not accessible_only or e["accessible"])
                and e["from_poi_id"] in pois
                and e["to_poi_id"] in pois
            ),
            key=lambda e: e["edge_id"],
        )
        sequence = 0
        # Unique sequence prevents comparing path dictionaries when distances tie.
        pending: list[tuple[int, int, str, list[dict]]] = [(0, 0, terminal["origin_poi_id"], [])]
        while pending:
            distance, _, current, path = heapq.heappop(pending)
            if current in visited:
                continue
            visited.add(current)
            if current == to_poi_id:
                return {
                    "status": "found",
                    "demo": registry["demo"],
                    "revision": snapshot["revision"],
                    "distance_m": distance,
                    "destination": pois[to_poi_id],
                    "steps": path,
                }
            for edge in edges:
                if edge["from_poi_id"] == current and edge["to_poi_id"] not in visited:
                    sequence += 1
                    heapq.heappush(pending, (distance + edge["distance_m"], sequence, edge["to_poi_id"], [*path, edge]))
        return {"status": "unreachable", "demo": registry["demo"], "revision": snapshot["revision"], "steps": []}

    def media(self, museum_id, gallery_id, entity_id, kind):
        result = self.scoped(museum_id, gallery_id, "media")
        result["items"] = [
            item
            for item in result["items"]
            if item["entity_id"] == entity_id
            and item["kind"] == kind
            and item["rights"] in ("cleared", "demo-only")
            and datetime.fromisoformat(item["license_expires_at"]) > self.clock()
        ]
        return result

    def authorize(self, museum_id, gallery_id, entity_id, media_id):
        result = self.media(museum_id, gallery_id, entity_id, "photo")
        matches = [m for m in result["items"] if m["media_id"] == media_id and m["rights"] == "cleared"]
        if result["demo"] or len(matches) != 1:
            raise ToolError("media_rights_not_allowed", 403)
        return {**result, "items": matches}
