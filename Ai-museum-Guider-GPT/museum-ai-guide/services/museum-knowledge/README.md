# museum-knowledge

AC-021～AC-030 knowledge foundation: versioned SQLite/PostgreSQL schema,
source/entity/exhibit/term/knowledge-pack contracts, atomic CRUD/import,
provenance-preserving PDF/DOCX extraction, alias resolution, hotwords and
read-only RAGFlow retrieval gateway.

All consumer calls go through KnowledgeGateway → ToolGateway → private handlers.
No agent database access, canonical context mutation or device control is provided.
Candidates retain UNKNOWN evidence status until a later Evidence Gate.

```bash
.venv/bin/python scripts/knowledge_demo.py
```

Run from repository root. The demo uses synthetic content and disposable SQLite.
See [startup, tools and acceptance](../../docs/AC-021-030.md) and
[database schema/migrations](../../docs/database/knowledge-v1.md).

AC-031～AC-040 extends this service with scoped retrieval, curator-reviewed
assertions, Evidence Gate and Answer Plans. API startup requires schema v2;
run the explicit `museum_knowledge.migrate up` first. Local vector/reranking
implementations are lexical baselines; real semantic models remain adapter work.
See [retrieval/evidence acceptance](../../docs/AC-031-040.md).
