"""Read-only RAGFlow retrieval adapter. Returns candidates, never truth verdicts."""

from __future__ import annotations

import json
import math
from urllib.parse import urlparse

import httpx

from .contracts import KnowledgeError


class RAGFlowGateway:
    def __init__(
        self, base_url: str, api_key: str, dataset_ids: list[str], *, transport: httpx.BaseTransport | None = None
    ) -> None:
        parsed = urlparse(base_url)
        if (
            parsed.scheme not in ("http", "https")
            or not parsed.hostname
            or parsed.username
            or parsed.password
            or parsed.query
            or parsed.fragment
        ):
            raise ValueError("Invalid configured RAGFlow URL")
        if not api_key.strip() or not dataset_ids or any(not item.strip() for item in dataset_ids):
            raise ValueError("RAGFlow credentials and dataset IDs required")
        self.dataset_ids = tuple(dataset_ids)
        self.client = httpx.Client(
            base_url=base_url.rstrip("/") + "/",
            headers={"Authorization": f"Bearer {api_key}"},
            timeout=10,
            transport=transport,
            follow_redirects=False,
        )

    def close(self) -> None:
        self.client.close()

    def search(
        self, question: str, limit: int = 5, *, mode: str | None = None, document_ids: list[str] | None = None
    ) -> dict:
        if not question.strip() or len(question) > 2000 or not 1 <= limit <= 50:
            raise KnowledgeError("invalid_retrieval_query")
        request = {
            "question": question,
            "dataset_ids": list(self.dataset_ids),
            "page": 1,
            "page_size": limit,
            "include_knowledge_compilation": False,
        }
        if mode is not None:
            if mode not in ("vector", "keyword", "hybrid"):
                raise KnowledgeError("invalid_retrieval_mode")
            request["keywords_similarity_weight"] = {"vector": 0.0, "keyword": 1.0, "hybrid": 0.5}[mode]
        if document_ids is not None:
            if not document_ids:
                return {"candidates": [], "evidence_status": "UNKNOWN"}
            request["document_ids"] = document_ids
        try:
            with self.client.stream(
                "POST",
                "api/v1/retrieval",
                json=request,
            ) as response:
                response.raise_for_status()
                raw = bytearray()
                for part in response.iter_bytes():
                    raw.extend(part)
                    if len(raw) > 2 * 1024 * 1024:
                        raise KnowledgeError("ragflow_response_too_large", 502)
                value = json.loads(raw)
        except httpx.TimeoutException as exc:
            raise KnowledgeError("ragflow_timeout", 504) from exc
        except (httpx.HTTPError, ValueError) as exc:
            raise KnowledgeError("ragflow_transport_error", 502) from exc
        if (
            not isinstance(value, dict)
            or type(value.get("code")) is not int
            or value.get("code") != 0
            or not isinstance(value.get("data"), dict)
        ):
            raise KnowledgeError("ragflow_business_error", 502)
        chunks = value["data"].get("chunks")
        if not isinstance(chunks, list):
            raise KnowledgeError("ragflow_invalid_response", 502)
        candidates = []
        for item in chunks[:limit]:
            if not isinstance(item, dict):
                raise KnowledgeError("ragflow_invalid_chunk", 502)
            text = item.get("content")
            chunk_id = item.get("id")
            document_id = item.get("document_id")
            dataset_id = item.get("dataset_id")
            score = item.get("similarity")
            if (
                not all(isinstance(v, str) and v for v in (text, chunk_id, document_id, dataset_id))
                or dataset_id not in self.dataset_ids
                or isinstance(score, bool)
                or not isinstance(score, (int, float))
                or not math.isfinite(score)
            ):
                raise KnowledgeError("ragflow_invalid_chunk", 502)
            candidates.append(
                {
                    "chunk_id": chunk_id,
                    "document_id": document_id,
                    "dataset_id": dataset_id,
                    "text": text,
                    "score": score,
                    "evidence_status": "UNKNOWN",
                }
            )
        return {"candidates": candidates, "evidence_status": "UNKNOWN"}
