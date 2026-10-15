"""Explicit HTTP display adapter and a local receiver with an injected presenter."""

from __future__ import annotations

import hashlib
import secrets
import threading
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlparse

import httpx
from fastapi import FastAPI, Header, HTTPException
from jsonschema import Draft202012Validator
from museum_tool_gateway.gateway import ToolError

IDENTIFIER = {"type": "string", "pattern": "^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$"}
DISPLAY_REQUEST = {
    "type": "object",
    "additionalProperties": False,
    "required": ["media_id", "session_id", "request_id"],
    "properties": dict.fromkeys(("media_id", "session_id", "request_id"), IDENTIFIER),
}


class HTTPDeviceSink:
    def __init__(self, base_url, token, *, transport=None):
        url = urlparse(base_url)
        if (
            not token
            or url.scheme not in ("https", "http")
            or not url.hostname
            or url.username
            or url.password
            or url.query
            or url.fragment
            or (url.scheme == "http" and url.hostname not in ("localhost", "127.0.0.1", "::1"))
        ):
            raise ValueError("Invalid display endpoint")
        self.client = httpx.Client(
            base_url=base_url.rstrip("/") + "/",
            headers={"Authorization": "Bearer " + token},
            timeout=3,
            trust_env=False,
            follow_redirects=False,
            transport=transport,
        )

    def show(self, media_id, session_id):
        raise ToolError("display_request_id_required", 422)

    def show_request(self, media_id, session_id, request_id):
        payload = {"media_id": media_id, "session_id": session_id, "request_id": request_id}
        if not Draft202012Validator(DISPLAY_REQUEST).is_valid(payload):
            raise ToolError("invalid_display_request", 422)
        try:
            response = self.client.post("v1/show", json=payload)
            response.raise_for_status()
            receipt = response.json()
            if (
                not isinstance(receipt, dict)
                or receipt.get("shown") is not True
                or receipt != {**payload, "shown": True}
            ):
                raise ToolError("invalid_display_acknowledgement", 502)
        except (httpx.HTTPError, ValueError) as exc:
            raise ToolError("display_unavailable", 503) from exc

    def close(self):
        self.client.close()


def create_device_app(token: str, *, authorize_session, resolve_asset, presenter) -> FastAPI:
    """Callbacks are trusted host bindings; no default presenter pretends to show media."""
    if not token or not callable(authorize_session) or not callable(resolve_asset) or not callable(presenter):
        raise ValueError("Explicit display bindings required")
    app = FastAPI(title="Museum display adapter")
    receipts: dict[tuple[str, str], dict] = {}
    lock = threading.RLock()

    @app.post("/v1/show")
    def show(payload: dict, authorization: str | None = Header(default=None)):
        if not (authorization or "").startswith("Bearer ") or not secrets.compare_digest(
            (authorization or "")[7:], token
        ):
            raise HTTPException(401, "display_authentication_required")
        if not Draft202012Validator(DISPLAY_REQUEST).is_valid(payload):
            raise HTTPException(422, "invalid_display_request")
        try:
            allowed = authorize_session(payload["session_id"]) is True
        except Exception as exc:
            raise HTTPException(503, "display_session_verification_failed") from exc
        if not allowed:
            raise HTTPException(403, "display_session_not_allowed")
        with lock:
            key = (payload["session_id"], payload["request_id"])
            if key in receipts:
                previous = receipts[key]
                if previous["media_id"] != payload["media_id"]:
                    raise HTTPException(409, "display_request_reused")
                if not previous.get("shown"):
                    raise HTTPException(409, "display_outcome_requires_reconciliation")
                return previous
            if len(receipts) >= 1024:
                raise HTTPException(503, "display_receipt_capacity")
            try:
                asset = resolve_asset(payload["media_id"])
            except ToolError as exc:
                raise HTTPException(exc.status, exc.code) from exc
            if (
                not asset
                or asset.get("approved") is not True
                or asset.get("rights") != "cleared"
                or asset.get("demo") is not False
            ):
                raise HTTPException(403, "display_asset_not_allowed")
            try:
                expiry = datetime.fromisoformat(asset["license_expires_at"])
                if expiry <= datetime.now(UTC):
                    raise HTTPException(403, "display_asset_license_expired")
                path = Path(asset["path"])
                content = path.read_bytes()
            except (ValueError, KeyError, OSError, TypeError) as exc:
                raise HTTPException(403, "display_asset_not_allowed") from exc
            if hashlib.sha256(content).hexdigest() != asset["content_sha256"]:
                raise HTTPException(409, "display_asset_hash_mismatch")
            # Preserve an uncertain outcome instead of automatically repeating a physical action.
            receipts[key] = {**payload, "shown": False}
            try:
                presenter(payload["media_id"], content)
            except Exception as exc:
                raise HTTPException(503, "display_presenter_failed") from exc
            receipts[key] = {**payload, "shown": True}
            return receipts[key]

    return app
