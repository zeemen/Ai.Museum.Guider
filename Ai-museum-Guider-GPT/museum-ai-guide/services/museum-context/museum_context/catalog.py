from __future__ import annotations

from typing import Protocol
from urllib.parse import urlparse

import httpx

from .contracts import ContextError


class ExhibitCatalog(Protocol):
    def exhibit(self, entity_id: str) -> dict: ...
    def aliases(self, label: str, museum_id: str) -> list[str]: ...


class HTTPKnowledgeCatalog:
    """Read-only business gateway calls; no knowledge database imports."""

    def __init__(self, base_url: str, read_key: str, *, transport: httpx.BaseTransport | None = None) -> None:
        parsed = urlparse(base_url)
        if (
            parsed.scheme not in ("http", "https")
            or not parsed.hostname
            or parsed.username
            or parsed.password
            or parsed.query
            or parsed.fragment
            or not read_key
        ):
            raise ValueError("Invalid knowledge gateway configuration")
        self.client = httpx.Client(
            base_url=base_url.rstrip("/") + "/",
            headers={"Authorization": f"Bearer {read_key}"},
            timeout=3,
            follow_redirects=False,
            trust_env=False,
            transport=transport,
        )

    def close(self) -> None:
        self.client.close()

    def call(self, operation: str, payload: dict):
        try:
            response = self.client.post(f"v1/tools/{operation}", json=payload)
            if response.status_code == 404:
                raise ContextError("exhibit_not_found", 404)
            response.raise_for_status()
            value = response.json()
            if not isinstance(value, dict) or "data" not in value:
                raise ContextError("invalid_catalog_response", 502)
            return value["data"]
        except (httpx.HTTPError, ValueError) as exc:
            raise ContextError("knowledge_gateway_unavailable", 503) from exc

    def exhibit(self, entity_id: str) -> dict:
        value = self.call("exhibit.get", {"identifier": entity_id})
        if (
            not isinstance(value, dict)
            or value.get("entity_id") != entity_id
            or not all(isinstance(value.get(key), str) for key in ("museum_id", "gallery_id"))
        ):
            raise ContextError("invalid_catalog_response", 502)
        return value

    def aliases(self, label: str, museum_id: str) -> list[str]:
        value = self.call("alias.resolve", {"label": label, "museum_id": museum_id})
        ids = value.get("entity_ids") if isinstance(value, dict) else None
        if not isinstance(ids, list) or len(ids) > 100 or not all(isinstance(item, str) for item in ids):
            raise ContextError("invalid_catalog_response", 502)
        return sorted(set(ids))
