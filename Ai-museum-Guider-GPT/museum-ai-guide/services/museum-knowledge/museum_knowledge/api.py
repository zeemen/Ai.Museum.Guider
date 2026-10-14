from __future__ import annotations

import os
import secrets
from contextlib import asynccontextmanager

import uvicorn
from fastapi import Body, Depends, FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from museum_tool_gateway.gateway import Principal, ToolError
from sqlalchemy.engine import Engine

from .contracts import KnowledgeError
from .database import make_engine
from .gateway import KnowledgeGateway
from .ragflow import RAGFlowGateway

READ = frozenset({"knowledge.read", "knowledge.retrieve"})
WRITE = READ | {"knowledge.write", "knowledge.ingest", "evidence.curate"}


def create_app(
    engine: Engine, write_key: str, read_key: str | None = None, ragflow: RAGFlowGateway | None = None
) -> FastAPI:
    if not write_key or (read_key is not None and (not read_key or read_key == write_key)):
        raise ValueError("Distinct nonempty API keys required")
    gateway = KnowledgeGateway(engine, ragflow)

    @asynccontextmanager
    async def lifespan(app):
        yield
        if ragflow:
            ragflow.close()

    app = FastAPI(title="Museum Knowledge Foundation", lifespan=lifespan)
    bearer = HTTPBearer(auto_error=False)

    def authenticate(
        credentials: HTTPAuthorizationCredentials | None = Depends(bearer),  # noqa: B008
    ) -> Principal:
        if credentials is None:
            raise ToolError("authentication_required", 401)
        key = credentials.credentials
        if secrets.compare_digest(key.encode(), write_key.encode()):
            return Principal("curator", WRITE)
        if read_key is not None and secrets.compare_digest(key.encode(), read_key.encode()):
            return Principal("guide", READ)
        raise ToolError("invalid_credentials", 401)

    @app.exception_handler(KnowledgeError)
    @app.exception_handler(ToolError)
    async def handle_error(request: Request, exc):
        return JSONResponse({"error": exc.code}, status_code=exc.status)

    @app.get("/health")
    def health():
        return {"status": "ok", "schema_version": 2}

    @app.post("/v1/tools/{operation}")
    def business_operation(
        operation: str,
        payload: dict = Body(...),  # noqa: B008
        principal: Principal = Depends(authenticate),  # noqa: B008
    ):
        return {"data": gateway.execute(operation, payload, principal)}

    return app


def main() -> None:
    engine = make_engine(os.environ["KNOWLEDGE_DATABASE_URL"])
    ragflow = None
    if os.getenv("RAGFLOW_BASE_URL"):
        ragflow = RAGFlowGateway(
            os.environ["RAGFLOW_BASE_URL"],
            os.environ["RAGFLOW_API_KEY"],
            [item.strip() for item in os.environ["RAGFLOW_DATASET_IDS"].split(",") if item.strip()],
        )
    app = create_app(engine, os.environ["KNOWLEDGE_WRITE_API_KEY"], os.getenv("KNOWLEDGE_READ_API_KEY"), ragflow)
    uvicorn.run(app, host="127.0.0.1", port=int(os.getenv("KNOWLEDGE_PORT", "8103")))


if __name__ == "__main__":
    main()
