"""Curated provenance storage behind the business gateway."""

from __future__ import annotations

from sqlalchemy import delete, insert, select, update

from .contracts import KnowledgeError
from .migrations.v0001 import REFS, TABLES, chunk
from .migrations.v0002 import assertion, binding, remote_link
from .repository import Repository, normalize


class EvidenceRepository(Repository):
    def chunk(self, identifier: str, connection) -> dict:
        row = connection.execute(select(chunk).where(chunk.c.chunk_id == identifier)).mappings().first()
        if row is None:
            raise KnowledgeError("chunk_not_found", 404)
        return dict(row)

    def bind_chunk(self, chunk_id: str, entity_ids: list[str]) -> dict:
        with self.transaction() as connection:
            record = self.chunk(chunk_id, connection)
            for entity_id in entity_ids:
                self.get("entity", entity_id, connection)
                links = REFS["entity"]
                if (
                    connection.scalar(
                        select(links.c.source_id).where(
                            links.c.owner_id == entity_id, links.c.source_id == record["source_id"]
                        )
                    )
                    is None
                ):
                    raise KnowledgeError("entity_source_not_linked")
            connection.execute(delete(binding).where(binding.c.chunk_id == chunk_id))
            if entity_ids:
                connection.execute(
                    insert(binding), [{"chunk_id": chunk_id, "entity_id": identifier} for identifier in entity_ids]
                )
        return {"chunk_id": chunk_id, "entity_ids": entity_ids}

    def validate_assertion(self, payload: dict, connection) -> None:
        self.get("entity", payload["entity_id"], connection)
        source = self.get("source", payload["source_id"], connection)
        record = self.chunk(payload["chunk_id"], connection)
        if record["source_id"] != payload["source_id"] or source["version"] != payload["source_version"]:
            raise KnowledgeError("assertion_source_mismatch")
        if payload["quote"] not in record["text"]:
            raise KnowledgeError("quote_not_in_source")
        if payload["relation"] == "direct" and normalize(payload["value"]) not in normalize(payload["quote"]):
            raise KnowledgeError("direct_value_not_in_quote")
        source_links = REFS["entity"]
        if (
            connection.scalar(
                select(source_links.c.source_id).where(
                    source_links.c.owner_id == payload["entity_id"], source_links.c.source_id == payload["source_id"]
                )
            )
            is None
        ):
            raise KnowledgeError("entity_source_not_linked")
        if (
            connection.scalar(
                select(binding.c.chunk_id).where(
                    binding.c.chunk_id == payload["chunk_id"], binding.c.entity_id == payload["entity_id"]
                )
            )
            is None
        ):
            raise KnowledgeError("chunk_not_bound_to_entity")

    def create_assertion(self, payload: dict) -> dict:
        with self.transaction() as connection:
            self.validate_assertion(payload, connection)
            columns = {
                key: payload[key]
                for key in (
                    "assertion_id",
                    "entity_id",
                    "source_id",
                    "chunk_id",
                    "source_version",
                    "predicate",
                    "review_status",
                )
            }
            connection.execute(insert(assertion).values(**columns, payload=payload))
        return payload

    def review_assertion(self, assertion_id: str, review_status: str) -> dict:
        with self.transaction() as connection:
            value = connection.scalar(select(assertion.c.payload).where(assertion.c.assertion_id == assertion_id))
            if value is None:
                raise KnowledgeError("assertion_not_found", 404)
            payload = {**value, "review_status": review_status}
            if review_status == "approved":
                self.validate_assertion(payload, connection)
            connection.execute(
                update(assertion)
                .where(assertion.c.assertion_id == assertion_id)
                .values(review_status=review_status, payload=payload)
            )
        return payload

    def assertions(self, entity_id: str, predicate: str | None = None) -> list[dict]:
        with self.engine.connect() as connection:
            self.get("entity", entity_id, connection)
            statement = (
                select(assertion.c.payload).where(assertion.c.entity_id == entity_id).order_by(assertion.c.assertion_id)
            )
            if predicate:
                statement = statement.where(assertion.c.predicate == predicate)
            return list(connection.scalars(statement))

    def evidence_rows(self, entity_id: str, predicate: str) -> list[dict]:
        sources = TABLES["source"]
        source_links = REFS["entity"]
        with self.engine.connect() as connection:
            self.get("entity", entity_id, connection)
            statement = (
                select(
                    assertion.c.payload.label("assertion"),
                    sources.c.payload.label("source"),
                    chunk.c.text,
                    binding.c.entity_id.label("bound_entity"),
                    source_links.c.owner_id.label("linked_entity"),
                )
                .join(sources, assertion.c.source_id == sources.c.source_id)
                .join(chunk, assertion.c.chunk_id == chunk.c.chunk_id)
                .outerjoin(
                    binding,
                    (binding.c.chunk_id == assertion.c.chunk_id) & (binding.c.entity_id == assertion.c.entity_id),
                )
                .outerjoin(
                    source_links,
                    (source_links.c.owner_id == assertion.c.entity_id)
                    & (source_links.c.source_id == assertion.c.source_id),
                )
                .where(assertion.c.entity_id == entity_id, assertion.c.predicate == predicate)
                .order_by(assertion.c.assertion_id)
            )
            return [dict(row) for row in connection.execute(statement).mappings()]

    def retrieval_rows(self, entity_id: str | None = None) -> list[dict]:
        sources = TABLES["source"]
        with self.engine.connect() as connection:
            statement = select(chunk, sources.c.payload.label("source")).join(
                sources, chunk.c.source_id == sources.c.source_id
            )
            if entity_id:
                self.get("entity", entity_id, connection)
                statement = statement.join(binding, binding.c.chunk_id == chunk.c.chunk_id).where(
                    binding.c.entity_id == entity_id
                )
                source_links = REFS["entity"]
                statement = statement.join(
                    source_links,
                    (source_links.c.source_id == chunk.c.source_id) & (source_links.c.owner_id == entity_id),
                )
            records = [
                dict(row) for row in connection.execute(statement.order_by(chunk.c.chunk_id).limit(5001)).mappings()
            ]
            if len(records) > 5000:
                raise KnowledgeError("local_corpus_limit_exceeded", 503)
            links: dict[str, list[str]] = {}
            for row in connection.execute(select(binding)):
                links.setdefault(row.chunk_id, []).append(row.entity_id)
            for record in records:
                record["entity_ids"] = sorted(links.get(record["chunk_id"], []))
            return records

    def link_remote(self, payload: dict) -> dict:
        with self.transaction() as connection:
            self.chunk(payload["chunk_id"], connection)
            keys = (
                remote_link.c.dataset_id == payload["dataset_id"],
                remote_link.c.document_id == payload["document_id"],
                remote_link.c.remote_chunk_id == payload["remote_chunk_id"],
            )
            previous = connection.scalar(select(remote_link.c.chunk_id).where(*keys))
            if previous is None:
                connection.execute(insert(remote_link).values(**payload))
            elif previous != payload["chunk_id"]:
                raise KnowledgeError("remote_mapping_conflict", 409)
        return payload

    def remote_mappings(self) -> dict[tuple[str, str, str], str]:
        with self.engine.connect() as connection:
            return {
                (row.dataset_id, row.document_id, row.remote_chunk_id): row.chunk_id
                for row in connection.execute(select(remote_link))
            }
