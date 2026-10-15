from __future__ import annotations

import secrets
from dataclasses import dataclass

from fastapi import FastAPI, Header, HTTPException
from museum_tool_gateway.gateway import Principal, ToolError

from .analytics import ResponseRecorder
from .contracts import AgentError, validate
from .runtime import Supervisor


@dataclass(frozen=True)
class TerminalRuntime:
    api_key: str
    principal: Principal
    supervisor: Supervisor


def create_app(terminals: dict[str, TerminalRuntime], *, recorder: ResponseRecorder | None = None) -> FastAPI:
    if (
        not terminals
        or any(not item.api_key for item in terminals.values())
        or len({item.api_key for item in terminals.values()}) != len(terminals)
    ):
        raise ValueError("Distinct terminal credentials required")
    for terminal_id, item in terminals.items():
        if item.principal.subject != "terminal:" + terminal_id:
            raise ValueError("Terminal principal mismatch")
    app = FastAPI(title="Museum Agent V0.1")

    @app.get("/health")
    def health():
        return {"status": "ok", "service": "agent", "scope": "process-liveness", "dependency_readiness": "unverified"}

    @app.post("/v1/respond")
    def respond(request: dict, authorization: str | None = Header(default=None)):
        token = (authorization or "").removeprefix("Bearer ")
        runtime = next((item for item in terminals.values() if secrets.compare_digest(item.api_key, token)), None)
        if runtime is None or not (authorization or "").startswith("Bearer "):
            raise HTTPException(401, "agent_authentication_required")
        started = recorder.clock() if recorder is not None else 0.0
        try:
            response = runtime.supervisor.run(request, runtime.principal)
            envelope = {"data": response, "interaction": runtime.supervisor.orchestrator.interaction.plan(response)}
            validate("interaction/response-envelope.schema.json", envelope)
            if recorder is not None:
                recorder.record(response["session_id"], response["response_id"], started)
            return envelope
        except (AgentError, ToolError) as exc:
            raise HTTPException(exc.status, exc.code) from exc

    return app
