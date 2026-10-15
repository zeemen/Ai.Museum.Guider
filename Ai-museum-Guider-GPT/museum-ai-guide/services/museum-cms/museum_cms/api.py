from __future__ import annotations

import json
import secrets
from pathlib import Path

from fastapi import FastAPI, Header, Request
from fastapi.responses import FileResponse, JSONResponse
from museum_tool_gateway.gateway import Principal, ToolError

from .service import ROLES, ConsoleGateway, Operator

STATIC = Path(__file__).parent / "static"


def create_app(console: ConsoleGateway, operators: dict[str, Operator]) -> FastAPI:
    tokens = [o.token for o in operators.values()]
    if (
        not operators
        or any(not t or len(t) > 512 for t in tokens)
        or len(set(tokens)) != len(tokens)
        or any(o.role not in ROLES for o in operators.values())
    ):
        raise ValueError("distinct operator tokens and valid roles required")
    for name, operator in operators.items():
        if not name or operator.role == "device" and operator.device_id not in console.devices.ids:
            raise ValueError("invalid operator binding")
        if operator.role != "device" and operator.device_id is not None:
            raise ValueError("device binding requires device role")
    app = FastAPI(title="Museum Operations Console", docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def headers(request: Request, call_next):
        response = await call_next(request)
        response.headers.update(
            {
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
                "Referrer-Policy": "no-referrer",
                "Content-Security-Policy": "default-src 'self'; object-src 'none'; base-uri 'none'; "
                "frame-ancestors 'none'; form-action 'self'",
            }
        )
        return response

    @app.exception_handler(ToolError)
    async def error(request: Request, exc: ToolError):
        return JSONResponse({"error": exc.code}, status_code=exc.status)

    @app.get("/")
    def home():
        return FileResponse(STATIC / "index.html")

    @app.get("/assets/{name}")
    def asset(name: str):
        if name not in ("app.js", "app.css"):
            raise ToolError("not_found", 404)
        return FileResponse(STATIC / name)

    @app.get("/health")
    def health():
        return {"status": "ok", "service": "cms", "scope": "process-liveness", "dependency_readiness": "unverified"}

    @app.post("/v1/tools/{operation}")
    async def tool(operation: str, request: Request, authorization: str | None = Header(default=None)):
        token = (authorization or "").removeprefix("Bearer ")
        found = next(
            ((name, o) for name, o in operators.items() if secrets.compare_digest(o.token.encode(), token.encode())),
            None,
        )
        if not (authorization or "").startswith("Bearer ") or found is None:
            raise ToolError("authentication_required", 401)
        name, operator = found
        data = bytearray()
        async for chunk in request.stream():
            data.extend(chunk)
            if len(data) > 15000000:
                raise ToolError("request_too_large", 413)
        if request.headers.get("content-type", "").split(";")[0] != "application/json":
            raise ToolError("json_required", 415)
        try:
            payload = json.loads(data)
        except (ValueError, UnicodeDecodeError) as exc:
            raise ToolError("invalid_json", 422) from exc
        if not isinstance(payload, dict):
            raise ToolError("invalid_arguments", 422)
        principal = Principal(
            "device:" + str(operator.device_id) if operator.role == "device" else "operator:" + name,
            ROLES[operator.role],
        )
        return {"data": console.execute(operation, payload, principal)}

    return app
