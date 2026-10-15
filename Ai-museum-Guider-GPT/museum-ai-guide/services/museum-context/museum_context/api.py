from __future__ import annotations

import json
import os
import secrets
from contextlib import asynccontextmanager
from pathlib import Path

import redis
import uvicorn
from fastapi import Body, Depends, FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from museum_tool_gateway.gateway import Principal, ToolError

from .catalog import HTTPKnowledgeCatalog
from .contracts import ROOT, ContextError
from .gateway import ContextGateway
from .resolver import ContextResolver
from .store import RedisContextStore


def create_app(gateway: ContextGateway, terminal_keys: dict[str, str], audit_key: str | None = None) -> FastAPI:
    if not terminal_keys or any(
        not key or terminal not in gateway.resolver.bindings for terminal, key in terminal_keys.items()
    ):
        raise ValueError("Configured terminal credentials required")
    keys = list(terminal_keys.values()) + ([audit_key] if audit_key else [])
    if len(set(keys)) != len(keys):
        raise ValueError("Distinct context keys required")
    bearer = HTTPBearer(auto_error=False)
    app = FastAPI(title="Museum Context Resolver")

    def authenticate(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)) -> Principal:  # noqa: B008
        if credentials is None:
            raise ContextError("authentication_required", 401)
        supplied = credentials.credentials.encode()
        for terminal_id, key in terminal_keys.items():
            if secrets.compare_digest(supplied, key.encode()):
                return Principal(
                    f"terminal:{terminal_id}", frozenset({"context.read", "context.write", f"terminal:{terminal_id}"})
                )
        if audit_key and secrets.compare_digest(supplied, audit_key.encode()):
            return Principal("context-auditor", frozenset({"context.read", "context.read.all"}))
        raise ContextError("invalid_credentials", 401)

    @app.exception_handler(ContextError)
    @app.exception_handler(ToolError)
    async def error(request: Request, exc):
        return JSONResponse({"error": exc.code}, status_code=exc.status)

    @app.get("/health")
    def health():
        return {"status": "ok", "resolver_version": "context-resolver/0.1"}

    @app.post("/v1/tools/{operation}")
    def operation(operation: str, payload: dict = Body(...), principal: Principal = Depends(authenticate)):  # noqa: B008
        return {"data": gateway.execute(operation, payload, principal)}

    return app


def main() -> None:
    policy = json.loads((ROOT / "config/context-policy.json").read_text())
    registry = json.loads(Path(os.environ["CONTEXT_TERMINAL_REGISTRY"]).read_text())
    client = redis.Redis.from_url(
        os.environ["REDIS_URL"], decode_responses=True, socket_connect_timeout=2, socket_timeout=2
    )
    client.ping()
    catalog = HTTPKnowledgeCatalog(os.environ["KNOWLEDGE_BASE_URL"], os.environ["KNOWLEDGE_READ_API_KEY"])
    store = RedisContextStore(
        client,
        namespace=os.getenv("CONTEXT_REDIS_NAMESPACE", "museum-context"),
        retention_seconds=policy["snapshot_retention_seconds"],
        max_history=policy["max_history"],
    )
    gateway = ContextGateway(ContextResolver(store, catalog, registry, policy=policy))
    app = create_app(gateway, json.loads(os.environ["CONTEXT_TERMINAL_KEYS"]), os.getenv("CONTEXT_AUDIT_API_KEY"))

    @asynccontextmanager
    async def lifespan(app):
        yield
        catalog.close()
        client.close()

    app.router.lifespan_context = lifespan
    uvicorn.run(app, host="127.0.0.1", port=int(os.getenv("CONTEXT_PORT", "8102")))


if __name__ == "__main__":
    main()
