from __future__ import annotations

import math
import re
from collections import Counter
from typing import Protocol

from .contracts import KnowledgeError
from .evidence_repository import EvidenceRepository
from .ragflow import RAGFlowGateway
from .repository import normalize


def tokens(text: str) -> list[str]:
    normalized = normalize(text)
    latin = re.findall(r"[a-z0-9]+", normalized)
    chinese = re.findall(r"[\u3400-\u9fff]+", normalized)
    return latin + [run[index : index + 2] for run in chinese for index in range(max(1, len(run) - 1))]


class Embedder(Protocol):
    def embed(self, text: str) -> dict[str, float]: ...


class NgramEmbedder:
    """Deterministic sparse lexical vectors; not a semantic embedding model."""

    def embed(self, text: str) -> dict[str, float]:
        return {key: float(value) for key, value in Counter(tokens(text)).items()}


def cosine(left: dict[str, float], right: dict[str, float]) -> float:
    left_norm = math.sqrt(sum(value * value for value in left.values()))
    right_norm = math.sqrt(sum(value * value for value in right.values()))
    if not left_norm or not right_norm:
        return 0.0
    return sum(value * right.get(key, 0) for key, value in left.items()) / left_norm / right_norm


class Reranker(Protocol):
    def scores(self, question: str, candidates: list[dict]) -> list[float]: ...


class LexicalReranker:
    """Stable local baseline; replace with a model adapter after evaluation."""

    def scores(self, question: str, candidates: list[dict]) -> list[float]:
        query = set(tokens(question))
        return [len(query & set(tokens(item["text"]))) / max(1, len(query)) for item in candidates]


class RetrievalService:
    def __init__(
        self,
        repository: EvidenceRepository,
        *,
        embedder: Embedder | None = None,
        reranker: Reranker | None = None,
        ragflow: RAGFlowGateway | None = None,
    ) -> None:
        self.repository = repository
        self.embedder = embedder or NgramEmbedder()
        self.reranker = reranker or LexicalReranker()
        self.ragflow = ragflow

    def search(
        self, question: str, entity_id: str | None = None, mode: str = "hybrid", limit: int = 5, backend: str = "local"
    ) -> dict:
        if not question.strip():
            raise KnowledgeError("empty_query")
        records = self.repository.retrieval_rows(entity_id)
        candidates = []
        if backend == "ragflow":
            if self.ragflow is None:
                raise KnowledgeError("ragflow_not_configured", 503)
            mappings = self.repository.remote_mappings()
            # Unbound remote text can never enter an entity-scoped result.
            by_id = {item["chunk_id"]: item for item in records}
            documents = sorted(
                {
                    doc
                    for (dataset, doc, _), local_id in mappings.items()
                    if local_id in by_id and dataset in self.ragflow.dataset_ids
                }
            )
            if entity_id and not documents:
                return {"candidates": [], "backend": backend, "evidence_status": "UNKNOWN"}
            remote = self.ragflow.search(question, limit=50, mode=mode, document_ids=documents if entity_id else None)[
                "candidates"
            ]
            for item in remote:
                mapped = mappings.get((item["dataset_id"], item["document_id"], item["chunk_id"]))
                record = by_id.get(mapped)
                if record is not None and item["text"] == record["text"]:
                    candidates.append(self.candidate(record, item["score"], ["ragflow"]))
        else:
            query = set(tokens(question))
            vector = self.embedder.embed(question) if mode != "keyword" else {}
            for record in records:
                lexical = len(query & set(tokens(record["text"]))) / max(1, len(query))
                vector_score = (
                    max(0.0, min(1.0, cosine(vector, self.embedder.embed(record["text"]))))
                    if mode != "keyword"
                    else 0.0
                )
                score = (
                    lexical if mode == "keyword" else vector_score if mode == "vector" else (lexical + vector_score) / 2
                )
                if score > 0:
                    candidates.append(
                        self.candidate(record, score, ["keyword", "vector"] if mode == "hybrid" else [mode])
                    )
        # Merge duplicate local chunk IDs before reranking.
        merged: dict[str, dict] = {}
        for item in candidates:
            previous = merged.get(item["chunk_id"])
            if previous is None or item["retrieval_score"] > previous["retrieval_score"]:
                merged[item["chunk_id"]] = item
        candidates = sorted(merged.values(), key=lambda item: (-item["retrieval_score"], item["chunk_id"]))[:100]
        scores = self.reranker.scores(question, candidates)
        if len(scores) != len(candidates) or any(
            isinstance(score, bool)
            or not isinstance(score, (int, float))
            or not math.isfinite(score)
            or not 0 <= score <= 1
            for score in scores
        ):
            raise KnowledgeError("invalid_reranker_response", 502)
        for item, score in zip(candidates, scores, strict=True):
            item["rerank_score"] = score
        candidates.sort(key=lambda item: (-item["rerank_score"], -item["retrieval_score"], item["chunk_id"]))
        return {"candidates": candidates[:limit], "backend": backend, "evidence_status": "UNKNOWN"}

    @staticmethod
    def candidate(record: dict, score: float, channels: list[str]) -> dict:
        return {
            "chunk_id": record["chunk_id"],
            "source_id": record["source_id"],
            "entity_ids": record["entity_ids"],
            "text": record["text"],
            "locator": record["locator"],
            "citation": record["source"]["citation"],
            "retrieval_score": score,
            "channels": channels,
            "evidence_status": "UNKNOWN",
        }
