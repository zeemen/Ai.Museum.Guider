from __future__ import annotations

import secrets
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime

from fastapi import FastAPI, Header, HTTPException
from museum_tool_gateway.gateway import Principal, ToolError

from .analytics import ResponseRecorder
from .canonical import validate_canonical
from .canonical_bridge import CanonicalAgentBridge
from .clip_guard import assert_plan_has_no_clips
from .contracts import AgentError, validate
from .runtime import Supervisor


@dataclass(frozen=True)
class TerminalRuntime:
    api_key: str
    principal: Principal
    supervisor: Supervisor


def create_app(
    terminals: dict[str, TerminalRuntime],
    *,
    recorder: ResponseRecorder | None = None,
    enable_canonical: bool = False,
) -> FastAPI:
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

    def authenticate(authorization: str | None) -> TerminalRuntime:
        token = (authorization or "").removeprefix("Bearer ").encode("utf-8")
        runtime = next(
            (item for item in terminals.values() if secrets.compare_digest(item.api_key.encode("utf-8"), token)), None
        )
        if runtime is None or not (authorization or "").startswith("Bearer "):
            raise HTTPException(401, "agent_authentication_required")
        return runtime

    @app.post("/v1/respond")
    def respond(request: dict, authorization: str | None = Header(default=None)):
        runtime = authenticate(authorization)
        started = recorder.clock() if recorder is not None else 0.0
        try:
            response = runtime.supervisor.run(request, runtime.principal)
            envelope = {"data": response, "interaction": runtime.supervisor.orchestrator.interaction.plan(response)}
            validate("interaction/response-envelope.schema.json", envelope)
            # Red line at the exit: a legacy 3D plan never carries clip semantics (see clip_guard).
            assert_plan_has_no_clips(envelope["interaction"])
            if recorder is not None:
                recorder.record(response["session_id"], response["response_id"], started)
            return envelope
        except (AgentError, ToolError) as exc:
            raise HTTPException(exc.status, exc.code) from exc

    if enable_canonical:

        @app.post("/v2/agent-events")
        def canonical_event(
            event: dict,
            authorization: str | None = Header(default=None),
            x_response_seq: int | None = Header(default=None),
        ):
            runtime = authenticate(authorization)
            try:
                validate_canonical("event-envelope", event)
                if event["type"] != "agent.request" or event["source"] != "system":
                    raise AgentError("unsupported_wire_event")
                request = event["payload"]
                validate_canonical("agent-request", request)
                if any(event[key] != request[key] for key in ("trace_id", "session_id", "turn_id")):
                    raise AgentError("wire_envelope_mismatch")
                # The A coordinator reserves this slot BEFORE dispatch. No local allocator.
                if x_response_seq is None or x_response_seq != event["seq"] + 1:
                    raise AgentError("wire_response_sequence_required")
                response = CanonicalAgentBridge(runtime.supervisor).respond(request, runtime.principal)
                identifier = uuid.uuid4().hex
                result = {
                    "event_id": f"EVT-{identifier[:8]}-{int(identifier[-4:], 16) % 10000:04d}",
                    "trace_id": event["trace_id"],
                    "session_id": event["session_id"],
                    "turn_id": event["turn_id"],
                    "seq": x_response_seq,
                    "type": "agent.response",
                    "ts": datetime.now(UTC).isoformat(),
                    "source": "agent",
                    "payload": response,
                }
                validate_canonical("event-envelope", result)
                return result
            except (AgentError, ToolError) as exc:
                raise HTTPException(exc.status, exc.code) from exc

    return app
