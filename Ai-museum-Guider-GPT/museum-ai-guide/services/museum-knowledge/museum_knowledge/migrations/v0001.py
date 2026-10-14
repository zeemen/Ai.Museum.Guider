"""Initial knowledge schema snapshot. Do not mutate after deployment."""

from sqlalchemy import (
    JSON,
    CheckConstraint,
    Column,
    ForeignKey,
    Index,
    Integer,
    MetaData,
    String,
    Table,
    Text,
    UniqueConstraint,
)

metadata = MetaData()
source = Table(
    "knowledge_source",
    metadata,
    Column("source_id", String(128), primary_key=True),
    Column("title", Text, nullable=False),
    Column("authority", String(2), nullable=False),
    Column("review_status", String(16), nullable=False),
    Column("version", Integer, nullable=False),
    Column("payload", JSON, nullable=False),
    CheckConstraint("version >= 1"),
    CheckConstraint("authority IN ('A1','A2','A3','A4','A5','A6','A7')"),
    CheckConstraint("review_status IN ('draft','approved','rejected')"),
)
entity = Table(
    "knowledge_entity",
    metadata,
    Column("entity_id", String(128), primary_key=True),
    Column("name", String(200), nullable=False),
    Column("entity_type", String(16), nullable=False),
    Column("payload", JSON, nullable=False),
    CheckConstraint("entity_type IN ('exhibit','person','period','place','concept')"),
)
entity_alias = Table(
    "knowledge_entity_alias",
    metadata,
    Column("entity_id", ForeignKey("knowledge_entity.entity_id", ondelete="CASCADE"), primary_key=True),
    Column("normalized", String(200), primary_key=True),
    Column("label", String(200), nullable=False),
)
Index("ix_entity_alias_normalized", entity_alias.c.normalized)
exhibit = Table(
    "knowledge_exhibit",
    metadata,
    Column("entity_id", ForeignKey("knowledge_entity.entity_id", ondelete="CASCADE"), primary_key=True),
    Column("museum_id", String(128), nullable=False),
    Column("gallery_id", String(128), nullable=False),
    Column("inventory_number", String(128), nullable=False),
    Column("payload", JSON, nullable=False),
    UniqueConstraint("museum_id", "inventory_number"),
)
Index("ix_exhibit_gallery", exhibit.c.museum_id, exhibit.c.gallery_id)
term = Table(
    "knowledge_term",
    metadata,
    Column("term_id", String(128), primary_key=True),
    Column("canonical", String(200), nullable=False),
    Column("payload", JSON, nullable=False),
)
term_alias = Table(
    "knowledge_term_alias",
    metadata,
    Column("normalized", String(200), primary_key=True),
    Column("term_id", ForeignKey("knowledge_term.term_id", ondelete="CASCADE"), nullable=False),
    Column("label", String(200), nullable=False),
)
Index("ix_term_alias_term", term_alias.c.term_id)
pack = Table(
    "knowledge_pack",
    metadata,
    Column("pack_id", String(128), primary_key=True),
    Column("entity_id", ForeignKey("knowledge_exhibit.entity_id", ondelete="CASCADE"), nullable=False),
    Column("language", String(16), nullable=False),
    Column("version", Integer, nullable=False),
    Column("review_status", String(16), nullable=False),
    Column("payload", JSON, nullable=False),
    CheckConstraint("version >= 1"),
    CheckConstraint("review_status IN ('draft','approved','rejected')"),
    UniqueConstraint("entity_id", "language", "version"),
)
Index("ix_pack_entity", pack.c.entity_id)
TABLES = {"source": source, "entity": entity, "exhibit": exhibit, "term": term, "knowledge-pack": pack}
REFS = {}
for kind, table in TABLES.items():
    if kind == "source":
        continue
    key = next(iter(table.primary_key.columns))
    link = Table(
        f"knowledge_{table.name.removeprefix('knowledge_')}_source",
        metadata,
        Column("owner_id", ForeignKey(f"{table.name}.{key.name}", ondelete="CASCADE"), primary_key=True),
        Column("source_id", ForeignKey("knowledge_source.source_id", ondelete="RESTRICT"), primary_key=True),
    )
    Index(f"ix_{link.name}_source", link.c.source_id)
    REFS[kind] = link
chunk = Table(
    "knowledge_chunk",
    metadata,
    Column("chunk_id", String(64), primary_key=True),
    Column("source_id", ForeignKey("knowledge_source.source_id", ondelete="RESTRICT"), nullable=False),
    Column("digest", String(64), nullable=False),
    Column("locator", String(200), nullable=False),
    Column("text", Text, nullable=False),
    UniqueConstraint("source_id", "digest", "locator"),
)
Index("ix_chunk_source", chunk.c.source_id)
