from __future__ import annotations

from functools import partial

from museum_tool_gateway.gateway import Principal, ToolGateway
from sqlalchemy.engine import Engine

from .contracts import REGISTRY, SCHEMAS, KnowledgeError
from .evidence import EvidenceService
from .evidence_repository import EvidenceRepository
from .ingestion import extract
from .ragflow import RAGFlowGateway
from .retrieval import Embedder, Reranker, RetrievalService

ID = {"type": "string", "pattern": "^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$"}


def arguments(properties: dict, required: list[str]) -> dict:
    return {"type": "object", "additionalProperties": False, "properties": properties, "required": required}


class KnowledgeGateway:
    """Public entry point. Every operation dispatches through ToolGateway."""

    def __init__(
        self,
        engine: Engine,
        ragflow: RAGFlowGateway | None = None,
        *,
        embedder: Embedder | None = None,
        reranker: Reranker | None = None,
    ) -> None:
        self._repository = EvidenceRepository(engine)
        self._retrieval_service = RetrievalService(
            self._repository, embedder=embedder, reranker=reranker, ragflow=ragflow
        )
        self._evidence_service = EvidenceService(self._repository)
        self._ragflow = ragflow
        self._tools = ToolGateway()
        for kind in ("source", "entity", "exhibit", "term", "knowledge-pack"):
            self._tools.register(
                f"{kind}.create",
                "knowledge.write",
                arguments({"payload": SCHEMAS[kind]}, ["payload"]),
                partial(self._repository.create, kind),
                REGISTRY,
            )
            self._tools.register(
                f"{kind}.replace",
                "knowledge.write",
                arguments({"identifier": ID, "payload": SCHEMAS[kind]}, ["identifier", "payload"]),
                partial(self._repository.replace, kind),
                REGISTRY,
            )
            self._tools.register(
                f"{kind}.get",
                "knowledge.read",
                arguments({"identifier": ID}, ["identifier"]),
                partial(self._repository.get, kind),
            )
            self._tools.register(
                f"{kind}.delete",
                "knowledge.write",
                arguments({"identifier": ID}, ["identifier"]),
                partial(self._repository.remove, kind),
            )
            self._tools.register(
                f"{kind}.list",
                "knowledge.read",
                arguments(
                    {
                        "limit": {"type": "integer", "minimum": 1, "maximum": 500},
                        "offset": {"type": "integer", "minimum": 0},
                    },
                    [],
                ),
                partial(self._repository.list_records, kind),
            )
        self._tools.register(
            "bundle.import",
            "knowledge.write",
            arguments({"bundle": SCHEMAS["bundle"]}, ["bundle"]),
            self._repository.import_bundle,
            REGISTRY,
        )
        self._tools.register(
            "alias.resolve",
            "knowledge.read",
            arguments({"label": {"type": "string", "minLength": 1, "maxLength": 200}, "museum_id": ID}, ["label"]),
            self._repository.resolve_alias,
        )
        self._tools.register("hotwords.generate", "knowledge.read", arguments({}, []), self._repository.hotwords)
        self._tools.register(
            "pack.current", "knowledge.read", arguments({"entity_id": ID}, ["entity_id"]), self._repository.current_pack
        )
        self._tools.register(
            "source.chunks", "knowledge.read", arguments({"source_id": ID}, ["source_id"]), self._repository.chunks
        )
        self._tools.register(
            "document.ingest",
            "knowledge.ingest",
            arguments(
                {
                    "source_id": ID,
                    "filename": {"type": "string", "minLength": 1, "maxLength": 200},
                    "content_base64": {"type": "string", "minLength": 1, "maxLength": 14_000_000},
                },
                ["source_id", "filename", "content_base64"],
            ),
            self._ingest,
        )
        self._tools.register(
            "knowledge.retrieve",
            "knowledge.retrieve",
            arguments(
                {
                    "question": {"type": "string", "minLength": 1, "maxLength": 2000},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 50},
                },
                ["question"],
            ),
            self._retrieve,
        )

        predicates = {"enum": ["material", "period", "color", "function", "discovery_location"]}
        query = {"type": "string", "minLength": 1, "maxLength": 2000, "pattern": "\\S"}
        self._tools.register(
            "chunk.bind",
            "evidence.curate",
            arguments(
                {"chunk_id": ID, "entity_ids": {"type": "array", "maxItems": 100, "uniqueItems": True, "items": ID}},
                ["chunk_id", "entity_ids"],
            ),
            self._repository.bind_chunk,
        )
        self._tools.register(
            "assertion.create",
            "evidence.curate",
            arguments({"payload": SCHEMAS["assertion"]}, ["payload"]),
            self._repository.create_assertion,
            REGISTRY,
        )
        self._tools.register(
            "assertion.review",
            "evidence.curate",
            arguments(
                {"assertion_id": ID, "review_status": {"enum": ["draft", "approved", "rejected"]}},
                ["assertion_id", "review_status"],
            ),
            self._repository.review_assertion,
        )
        self._tools.register(
            "assertion.list",
            "knowledge.read",
            arguments({"entity_id": ID, "predicate": predicates}, ["entity_id"]),
            self._repository.assertions,
        )
        self._tools.register(
            "ragflow.link",
            "evidence.curate",
            arguments({"payload": SCHEMAS["ragflow-link"]}, ["payload"]),
            self._repository.link_remote,
            REGISTRY,
        )
        self._tools.register(
            "retrieval.search",
            "knowledge.retrieve",
            arguments(
                {
                    "question": query,
                    "entity_id": ID,
                    "mode": {"enum": ["vector", "keyword", "hybrid"]},
                    "backend": {"enum": ["local", "ragflow"]},
                    "limit": {"type": "integer", "minimum": 1, "maximum": 50},
                },
                ["question"],
            ),
            self._retrieval_service.search,
        )
        self._tools.register(
            "evidence.evaluate",
            "knowledge.read",
            arguments({"entity_id": ID, "predicate": predicates}, ["entity_id", "predicate"]),
            self._evidence_service.evaluate,
        )
        self._tools.register(
            "claim.verify",
            "knowledge.read",
            arguments(
                {
                    "entity_id": ID,
                    "predicate": predicates,
                    "value": {"type": "string", "minLength": 1, "maxLength": 500, "pattern": "\\S"},
                },
                ["entity_id", "predicate", "value"],
            ),
            self._evidence_service.verify,
        )
        self._tools.register(
            "answer.plan",
            "knowledge.read",
            arguments(
                {
                    "question": query,
                    "entity_id": ID,
                    "predicate": predicates,
                    "max_duration_ms": {"type": "integer", "minimum": 1000, "maximum": 45000},
                },
                ["question", "entity_id", "predicate"],
            ),
            self._evidence_service.plan,
        )

    def execute(self, tool: str, payload: dict, principal: Principal):
        return self._tools.execute(tool, payload, principal)

    def _ingest(self, source_id: str, filename: str, content_base64: str) -> dict:
        import base64

        self._repository.get("source", source_id)
        try:
            data = base64.b64decode(content_base64, validate=True)
        except ValueError as exc:
            raise KnowledgeError("invalid_base64") from exc
        return self._repository.save_chunks(source_id, extract(source_id, filename, data))

    def _retrieve(self, question: str, limit: int = 5) -> dict:
        if self._ragflow is None:
            raise KnowledgeError("ragflow_not_configured", 503)
        return self._ragflow.search(question, limit)
