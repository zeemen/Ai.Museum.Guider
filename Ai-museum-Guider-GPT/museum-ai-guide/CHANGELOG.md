# Changelog

## Unreleased — isolated storage acceptance follow-up
- Added disposable native PostgreSQL/Redis orchestration with loopback binding, random credentials and owned-process cleanup.
- Added real PostgreSQL evidence/catalogue backup/restore, post-restore revocation and original/nonempty restore-target rejection exercises.
- Added concurrent PostgreSQL catalogue CAS verification and strict regression with all external storage tests enabled.
- Recorded runtime source provenance separately from Linux/container and real museum acceptance.

## Unreleased — AC-111～AC-120
- Added SHA-pinned GitHub Actions gates and manual source-candidate packaging with no automatic production deployment.
- Added Linux loopback host-network Compose, isolated service env templates, runtime image recipe and dependency snapshot.
- Added bounded ZIP packages, external and per-file hashes, exclusive installs and verified atomic source-pointer rollback.
- Added process-liveness health routes, constrained probes, opt-in bounded watchdog and explicit-duration soak reports.
- Added consistent SQLite backup/new-file restore and guarded PostgreSQL dump/empty-target restore wrappers.
- Added temporary local release exercise and an uncompleted pilot acceptance checklist; real deployment, image build, PostgreSQL restore and 72h soak remain pending.

## Unreleased — AC-101～AC-110
- Added loopback operator console with viewer/editor/curator roles and scoped device credentials.
- Added structured knowledge editing, draft-only submission, PDF/DOCX gateway upload, binding and independent review.
- Added bounded expiring question metadata logs, gap queues and explicit consent gates for optional question text.
- Added UX cohort import, metrics and non-executing session replay, heartbeat freshness and validated release manifests.
- Added a complete local/CI regression command with isolated HTTP integrations, step logs, JUnit and strict integration mode.
- Production SSO/audit, database-level concurrent editing CAS and physical device validation remain pending.

## Unreleased — AC-091～AC-100
- Added strict, bounded UX event journals, atomic batches, stage profiling and slow observation analysis.
- Added explicit correction/cut-review denominators and closed-session conversation depth metrics.
- Added observed-playback gesture frequency review and opt-in proactive cooldown reservations.
- Added deterministic, non-executing interaction replay and escaped local HTML/JSON dashboards.
- Added optional Agent API successful-response timing; retries deduplicate and capacity failures preserve responses.
- Synthetic evaluation fixtures remain separate from real visitor UX and audible latency acceptance.

## Unreleased — AC-081～AC-090
- Added scoped POI resolution, approved-edge routes and versioned SQL catalogue publication with CAS.
- Added facility/media persistence, explicit V1 migration, timezone-aware license checks and asset SHA256 validation.
- Added request-bound HTTP display adapter/receiver with session verification, strict acknowledgements and retry protection.
- Added grounded CompareExhibits, directory-based RecommendNext and complete landmark navigation speech.
- Added actual loopback HTTP integration and reproducible synthetic smoke report; physical display acceptance remains pending.

## Unreleased — AC-071～AC-080
- Added Interaction Director, gesture scheduling/cooldowns, gaze protocol and status-based emotion mapping.
- Added speech settings, bounded pause markup, approved IPA dictionaries and paginated subtitles.
- Added screen-binding consistency checks with receipt-preserving direction fallbacks.
- Added an authenticated response envelope with a separate interaction plan; frozen Response Plan remains compatible.
- Added expected-response playback guards, cancellation cleanup and 18 synthetic avatar protocol fixtures.
- UE5 playback, physical direction and real TTS/IPA acceptance remain pending.

## Unreleased — AC-061～AC-070
- Added structured question focus and explanation contracts, verified Answer Plan compilation and fact-only conversational rendering.
- Added whole-fact duration control, bounded response fallbacks, avoid-topic checks and structural relevance scoring/gating.
- Added evidence-backed premise correction and conservative topic correction without canonical context mutation.
- Added optional max_duration_ms request constraints; authority overrides remain forbidden.
- Added synthetic explanation regression fixtures, a reproducible report and Agent integration coverage.
- Causal explanations remain unsupported without reviewed causal evidence; human UX scores remain unmeasured.

## Unreleased — AC-051～AC-060
- Added authenticated terminal-scoped Agent API, Supervisor, rule router and six registered skills.
- Added input-snapshot reference resolution and per-fact evidence verification without database access.
- Added independent facility/media registries, permission/rights gates and deny-by-default device sinks.
- Added explicit realtime interrupt binding and bounded execution receipts to prevent duplicate actions.
- Added frozen Response Plan composition, safe fallbacks and 26 Agent regressions.

## Unreleased — AC-041～AC-050
- Added canonical context/snapshot and terminal registry contracts, immutable snapshots and resolver-owned transitions.
- Added permission-checked Context API with terminal scope and read-only audit credentials.
- Added Redis CAS transactions, separate session/history TTLs, pinned terminal/policy versions and replay.
- Added scoped touch/alias selection, current/previous/comparison references and confidence/expiry guards.
- Added eight-turn history bound to the original input snapshot, idempotent completed-turn writes and stale-revision protection.
- Added isolated HTTP demos and context regressions; measured local Redis-backed queries separately from real museum accuracy.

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
