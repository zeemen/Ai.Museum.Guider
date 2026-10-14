"""Private persistence implementation. No agent or UE consumer imports this module."""

from __future__ import annotations

import unicodedata
from contextlib import contextmanager

from sqlalchemy import delete, insert, select, update
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.exc import IntegrityError

from .contracts import KnowledgeError
from .database import require_migrated
from .migrations.v0001 import REFS, TABLES, chunk, entity_alias, term_alias


def normalize(value: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


class Repository:
    def __init__(self, engine: Engine) -> None:
        require_migrated(engine)
        self.engine = engine

    @contextmanager
    def transaction(self):
        try:
            with self.engine.begin() as connection:
                yield connection
        except IntegrityError as exc:
            raise KnowledgeError("constraint_conflict", 409) from exc

    def get(self, kind: str, identifier: str, connection: Connection | None = None) -> dict:
        if connection is None:
            with self.engine.connect() as conn:
                return self.get(kind, identifier, conn)
        table = TABLES[kind]
        key = next(iter(table.primary_key.columns))
        row = connection.execute(select(table.c.payload).where(key == identifier)).first()
        if row is None:
            raise KnowledgeError("not_found", 404)
        return row[0]

    def list_records(self, kind: str, limit: int = 50, offset: int = 0) -> list[dict]:
        table = TABLES[kind]
        with self.engine.connect() as connection:
            return list(
                connection.scalars(
                    select(table.c.payload).order_by(*table.primary_key.columns).limit(limit).offset(offset)
                )
            )

    def put(self, connection: Connection, kind: str, payload: dict, replace: bool = False) -> dict:
        table = TABLES[kind]
        key = next(iter(table.primary_key.columns))
        identifier = payload[key.name]
        if replace:
            previous = self.get(kind, identifier, connection)
            if kind == "entity" and previous["entity_type"] != payload["entity_type"]:
                raise KnowledgeError("entity_type_immutable", 409)
            if (
                kind in ("source", "knowledge-pack")
                and payload != previous
                and payload["version"] <= previous["version"]
            ):
                raise KnowledgeError("version_must_increase", 409)
        if kind == "exhibit":
            parent = self.get("entity", identifier, connection)
            if parent["entity_type"] != "exhibit":
                raise KnowledgeError("exhibit_requires_exhibit_entity")
        if kind in REFS:
            for source_id in payload["source_ids"]:
                self.get("source", source_id, connection)
        if kind == "knowledge-pack":
            self.get("exhibit", payload["entity_id"], connection)
        values = {col.name: payload[col.name] for col in table.columns if col.name != "payload"}
        values["payload"] = payload
        if replace:
            connection.execute(update(table).where(key == identifier).values(**values))
        else:
            connection.execute(insert(table).values(**values))
        if kind in REFS:
            links = REFS[kind]
            connection.execute(delete(links).where(links.c.owner_id == identifier))
            connection.execute(
                insert(links), [{"owner_id": identifier, "source_id": sid} for sid in payload["source_ids"]]
            )
        if kind in ("entity", "term"):
            alias_table = entity_alias if kind == "entity" else term_alias
            owner_key = alias_table.c.entity_id if kind == "entity" else alias_table.c.term_id
            connection.execute(delete(alias_table).where(owner_key == identifier))
            canonical = payload["name" if kind == "entity" else "canonical"]
            labels = {normalize(label): label for label in [canonical, *payload["aliases"]]}
            if "" in labels:
                raise KnowledgeError("empty_normalized_alias")
            connection.execute(
                insert(alias_table),
                [
                    {owner_key.name: identifier, "normalized": normalized, "label": label}
                    for normalized, label in labels.items()
                ],
            )
        return payload

    def create(self, kind: str, payload: dict) -> dict:
        with self.transaction() as connection:
            return self.put(connection, kind, payload)

    def replace(self, kind: str, identifier: str, payload: dict) -> dict:
        key = next(iter(TABLES[kind].primary_key.columns)).name
        if payload[key] != identifier:
            raise KnowledgeError("identifier_mismatch")
        with self.transaction() as connection:
            return self.put(connection, kind, payload, replace=True)

    def remove(self, kind: str, identifier: str) -> None:
        table = TABLES[kind]
        key = next(iter(table.primary_key.columns))
        with self.transaction() as connection:
            self.get(kind, identifier, connection)
            connection.execute(delete(table).where(key == identifier))

    def import_bundle(self, bundle: dict) -> dict:
        count = 0
        with self.transaction() as connection:
            for collection, kind in (
                ("sources", "source"),
                ("entities", "entity"),
                ("exhibits", "exhibit"),
                ("terms", "term"),
                ("packs", "knowledge-pack"),
            ):
                key = next(iter(TABLES[kind].primary_key.columns)).name
                seen = set()
                for payload in bundle[collection]:
                    identifier = payload[key]
                    if identifier in seen:
                        raise KnowledgeError("duplicate_bundle_id", 409)
                    seen.add(identifier)
                    try:
                        previous = self.get(kind, identifier, connection)
                    except KnowledgeError as exc:
                        if exc.status != 404:
                            raise
                        self.put(connection, kind, payload)
                        count += 1
                    else:
                        if previous != payload:
                            raise KnowledgeError("bundle_existing_id_conflict", 409)
        return {"inserted": count}

    def resolve_alias(self, label: str, museum_id: str | None = None) -> dict:
        statement = select(entity_alias.c.entity_id).where(entity_alias.c.normalized == normalize(label))
        if museum_id:
            exhibits = TABLES["exhibit"]
            statement = statement.join(exhibits, entity_alias.c.entity_id == exhibits.c.entity_id).where(
                exhibits.c.museum_id == museum_id
            )
        with self.engine.connect() as connection:
            candidates = sorted(set(connection.scalars(statement)))
        return {
            "status": "resolved" if len(candidates) == 1 else "ambiguous" if candidates else "unknown",
            "entity_ids": candidates,
        }

    def hotwords(self) -> list[dict]:
        words: dict[str, dict] = {}
        with self.engine.connect() as connection:
            for table in (entity_alias, term_alias):
                for row in connection.execute(select(table.c.normalized, table.c.label).order_by(table.c.normalized)):
                    words.setdefault(row.normalized, {"text": row.label, "normalized": row.normalized})
            for payload in connection.scalars(select(TABLES["term"].c.payload)):
                for label in [payload["canonical"], *payload["aliases"]]:
                    words[normalize(label)]["pronunciation"] = payload["pronunciation"]
            for payload in connection.scalars(
                select(TABLES["knowledge-pack"].c.payload).where(TABLES["knowledge-pack"].c.review_status == "approved")
            ):
                for label in payload["asr_aliases"]:
                    key = normalize(label)
                    words.setdefault(key, {"text": label, "normalized": key})
        return [words[key] for key in sorted(words)]

    def current_pack(self, entity_id: str) -> dict:
        table = TABLES["knowledge-pack"]
        with self.engine.connect() as connection:
            self.get("exhibit", entity_id, connection)
            packs = connection.scalars(
                select(table.c.payload)
                .where(table.c.entity_id == entity_id, table.c.review_status == "approved")
                .order_by(table.c.version.desc())
            )
            for payload in packs:
                sources = [self.get("source", sid, connection) for sid in payload["source_ids"]]
                if all(source["review_status"] == "approved" for source in sources):
                    return {
                        "available": True,
                        "demo": any(source["source_type"] == "demo" for source in sources),
                        "evidence_status": "UNKNOWN",
                        "pack": payload,
                    }
        return {"available": False, "demo": False, "evidence_status": "UNKNOWN", "pack": None}

    def save_chunks(self, source_id: str, chunks: list[dict]) -> dict:
        inserted = 0
        with self.transaction() as connection:
            self.get("source", source_id, connection)
            for record in chunks:
                if connection.scalar(select(chunk.c.chunk_id).where(chunk.c.chunk_id == record["chunk_id"])) is None:
                    connection.execute(insert(chunk).values(**record))
                    inserted += 1
        return {"inserted": inserted, "total": len(chunks)}

    def chunks(self, source_id: str) -> list[dict]:
        with self.engine.connect() as connection:
            self.get("source", source_id, connection)
            return [
                dict(row)
                for row in connection.execute(
                    select(chunk).where(chunk.c.source_id == source_id).order_by(chunk.c.locator)
                ).mappings()
            ]
