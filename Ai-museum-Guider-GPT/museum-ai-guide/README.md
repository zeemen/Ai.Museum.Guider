# Museum AI Guide

Museum AI Guide is a context-aware, evidence-grounded museum digital guide platform.

## MVP scope
- 1 museum gallery
- 30–50 exhibits
- 1 UE5 MetaHuman guide
- Chinese voice interaction
- Context-aware Q&A
- Evidence-gated answers
- Realtime interruption
- Media/facility tool calls

## Architecture
Core product contracts are frozen under `contracts/` and must be treated as the source of truth.

Services:
- `museum-agent`: supervisor, skills, policy, response planning
- `museum-context`: canonical context, resolver, snapshots
- `museum-knowledge`: entities, retrieval, evidence
- `museum-tool-gateway`: museum tools and device-safe actions
- `museum-realtime`: VAD/ASR/turn-taking/TTS streaming
- `museum-cms`: operations and curator console
- `museum-ue5`: avatar client

## Quick start
```bash
cp .env.example .env
docker compose -f infra/docker-compose.dev.yml up --build
```

## Development rule
Every change must preserve the contracts under `contracts/` unless an architecture decision explicitly approves a versioned contract change.

## Conversation Core development slice

AC-007～AC-020 now has a local WebSocket runtime, streaming Mock ASR/TTS,
cancellation, playback acknowledgements, metrics, regression tests, and a UE5
plugin skeleton. See [implementation and acceptance record](docs/AC-007-020.md)
for startup commands and the remaining real voice/UE5 validation.

## Knowledge Foundation

AC-021～AC-030 adds the knowledge database, validated CRUD/import tools,
PDF/DOCX source ingestion, alias/term registry, Knowledge Packs, hotwords and a
RAGFlow retrieval adapter. Run `.venv/bin/python scripts/knowledge_demo.py` for
an isolated demo with 30 synthetic exhibits. See [acceptance and API guide](docs/AC-021-030.md).

## Retrieval and Evidence

AC-031～AC-040 adds entity-scoped retrieval, embedding/reranking adapter seams,
curated assertion provenance, a five-state Evidence Gate and Answer Plan contracts.
Run `.venv/bin/python scripts/run_evidence_golden.py` for 200 synthetic rule cases.
Upgrade the knowledge database with `museum_knowledge.migrate up` before starting
the updated API. See [implementation and acceptance](docs/AC-031-040.md).
