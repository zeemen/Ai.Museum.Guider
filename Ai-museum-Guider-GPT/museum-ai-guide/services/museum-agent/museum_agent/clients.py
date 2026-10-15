from __future__ import annotations

from typing import Protocol
from urllib.parse import urlparse

import httpx

from .contracts import AgentError


class BusinessGateway(Protocol):
    def call(self, operation: str, payload: dict): ...


class HTTPBusinessGateway:
    def __init__(self, base_url: str, key: str, *, transport: httpx.BaseTransport | None = None):
        parsed = urlparse(base_url)
        if (
            parsed.scheme not in ("http", "https")
            or not parsed.hostname
            or parsed.username
            or parsed.password
            or parsed.query
            or parsed.fragment
            or not key
        ):
            raise ValueError("Invalid gateway configuration")
        self.client = httpx.Client(
            base_url=base_url.rstrip("/") + "/",
            headers={"Authorization": f"Bearer {key}"},
            timeout=3,
            follow_redirects=False,
            trust_env=False,
            transport=transport,
        )

    def call(self, operation: str, payload: dict):
        try:
            response = self.client.post(f"v1/tools/{operation}", json=payload)
            if response.status_code in (401, 403):
                raise AgentError("gateway_not_allowed", 403)
            response.raise_for_status()
            value = response.json()
            if not isinstance(value, dict) or "data" not in value:
                raise AgentError("invalid_gateway_response", 502)
            return value["data"]
        except (httpx.HTTPError, ValueError) as exc:
            raise AgentError("gateway_unavailable", 503) from exc

    def close(self):
        self.client.close()
