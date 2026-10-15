from __future__ import annotations

from urllib.parse import urlparse

import httpx
from museum_tool_gateway.gateway import ToolError


class KnowledgeClient:
    """Configured business endpoint only. No redirects, environment proxy or visitor URLs."""

    def __init__(self, base_url: str, key: str, *, transport: httpx.BaseTransport | None = None):
        parsed = urlparse(base_url)
        if (
            parsed.scheme not in ("http", "https")
            or not parsed.hostname
            or parsed.username
            or parsed.password
            or parsed.query
            or parsed.fragment
            or parsed.path not in ("", "/")
            or not key
            or parsed.scheme == "http"
            and parsed.hostname not in ("localhost", "127.0.0.1", "::1")
        ):
            raise ValueError("invalid knowledge endpoint")
        self.client = httpx.Client(
            base_url=base_url.rstrip("/") + "/",
            headers={"Authorization": "Bearer " + key},
            timeout=10,
            follow_redirects=False,
            trust_env=False,
            transport=transport,
        )

    def call(self, operation: str, payload: dict):
        try:
            response = self.client.post("v1/tools/" + operation, json=payload)
            if response.status_code in (400, 401, 403, 404, 409, 422):
                code = response.json().get("error", "knowledge_rejected")
                if not isinstance(code, str) or not code.replace("_", "").isalnum() or len(code) > 100:
                    code = "knowledge_rejected"
                raise ToolError(code, response.status_code)
            response.raise_for_status()
            body = response.json()
            if not isinstance(body, dict) or set(body) != {"data"}:
                raise ValueError("invalid response")
            return body["data"]
        except (httpx.HTTPError, ValueError, AttributeError) as exc:
            raise ToolError("knowledge_unavailable", 503) from exc

    def close(self):
        self.client.close()
