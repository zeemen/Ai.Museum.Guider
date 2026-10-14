# Changelog

## Unreleased — AC-031～AC-040
- Added additive v2 migration for scoped chunks, curated assertions and RAGFlow chunk mappings; preserves v1 records and guards extension rollback.
- Added keyword/vector/hybrid retrieval with injected embedding/reranking interfaces and entity/source scope checks.
- Added independently scored five-state Evidence Gate, UNKNOWN fallbacks, conflict blocking and claim verification skeleton.
- Added Answer Plan contract that forbids factual answers for non-CONFIRMED evidence.
- Added curator-only assertion/binding tools; source revisions, review revocation and association removal invalidate evidence.
- Added 200 synthetic golden rule cases and report, explicitly separate from real museum accuracy.

## Unreleased — AC-021～AC-030
- Added versioned knowledge database migrations, foreign-key constraints and guarded empty-database rollback for PostgreSQL/SQLite.
- Added Source, Entity, Exhibit, Term, Knowledge Pack and atomic bundle import contracts and CRUD tools.
- Added schema-validated, permission-checked ToolGateway dispatch and authenticated local knowledge API.
- Added provenance-preserving PDF/DOCX ingestion, normalized alias resolution, ambiguity handling and deterministic hotword generation.
- Added read-only RAGFlow retrieval with configured dataset scope, error handling and UNKNOWN candidate evidence.
- Added 30 synthetic exhibits and 10 demo Knowledge Packs, runnable HTTP demo and knowledge regression tests.

## Unreleased — AC-007～AC-020
- Added a local streaming WebSocket conversation runtime with isolated sessions and validated payloads.
- Added bounded streaming ASR input, pause detection, PCM TTS fixtures, cancellation and playback acknowledgements.
- Added monotonic first-audio/cancellation/stop-ACK latency summaries and AEC integration interfaces.
- Added a UE5 event client and five-state avatar plugin skeleton; Unreal compilation remains pending.
- Added realtime regression tests and documented mock limitations and hardware acceptance gates.
- Corrected async streaming interface annotations and changed Mock TTS bytes from text to PCM16.

## 0.1.0 - Bootstrap
- Created repository skeleton.
- Added frozen event, agent, skill result, response plan, and speech contracts.
- Added development PostgreSQL/Redis compose stack.
- Added contract schema validation tests.
