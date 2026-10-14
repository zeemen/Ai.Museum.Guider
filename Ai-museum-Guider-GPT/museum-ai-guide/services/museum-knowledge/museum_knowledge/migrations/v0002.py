"""Add scoped chunks, versioned curated assertions and remote chunk mappings."""

from sqlalchemy import JSON, CheckConstraint, Column, ForeignKey, Index, Integer, MetaData, String, Table

from .v0001 import metadata as initial_metadata

metadata = MetaData()
for table in initial_metadata.sorted_tables:
    table.to_metadata(metadata)
binding = Table(
    "knowledge_chunk_entity",
    metadata,
    Column("chunk_id", ForeignKey("knowledge_chunk.chunk_id", ondelete="CASCADE"), primary_key=True),
    Column("entity_id", ForeignKey("knowledge_entity.entity_id", ondelete="CASCADE"), primary_key=True),
)
Index("ix_chunk_binding_entity", binding.c.entity_id)
assertion = Table(
    "knowledge_assertion",
    metadata,
    Column("assertion_id", String(128), primary_key=True),
    Column("entity_id", ForeignKey("knowledge_entity.entity_id", ondelete="CASCADE"), nullable=False),
    Column("source_id", ForeignKey("knowledge_source.source_id", ondelete="RESTRICT"), nullable=False),
    Column("chunk_id", ForeignKey("knowledge_chunk.chunk_id", ondelete="RESTRICT"), nullable=False),
    Column("source_version", Integer, nullable=False),
    Column("predicate", String(32), nullable=False),
    Column("review_status", String(16), nullable=False),
    Column("payload", JSON, nullable=False),
    CheckConstraint("source_version >= 1"),
    CheckConstraint("review_status IN ('draft','approved','rejected')"),
    CheckConstraint("predicate IN ('material','period','color','function','discovery_location')"),
)
Index("ix_assertion_entity_predicate", assertion.c.entity_id, assertion.c.predicate)
Index("ix_assertion_source", assertion.c.source_id)
Index("ix_assertion_chunk", assertion.c.chunk_id)
remote_link = Table(
    "knowledge_remote_chunk",
    metadata,
    Column("dataset_id", String(128), primary_key=True),
    Column("document_id", String(128), primary_key=True),
    Column("remote_chunk_id", String(128), primary_key=True),
    Column("chunk_id", ForeignKey("knowledge_chunk.chunk_id", ondelete="CASCADE"), nullable=False),
)
Index("ix_remote_link_chunk", remote_link.c.chunk_id)
NEW_TABLES = [binding, assertion, remote_link]
