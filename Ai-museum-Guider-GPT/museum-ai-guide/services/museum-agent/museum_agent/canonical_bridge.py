"""Trusted Context + read-only Supervisor -> frozen A-zone video contracts."""

from __future__ import annotations

import copy
from datetime import UTC, datetime

from museum_tool_gateway.gateway import Principal

from .canonical import validate_canonical
from .contracts import AgentError, validate
from .runtime import Supervisor

READ_ONLY_SKILLS = frozenset(
    {
        "ExplainExhibit",
        "AnswerKnowledgeQuestion",
        "FacilityQuery",
        "Navigate",
        "CompareExhibits",
        "RecommendNext",
        "Fallback",
    }
)
STATUS = {
    "SUCCESS": "ok",
    "PARTIAL_SUCCESS": "partial",
    "NEED_CLARIFICATION": "partial",
    "NO_EVIDENCE": "unknown",
    "TOOL_FAILED": "error",
    "NOT_ALLOWED": "refused",
    "UNSUPPORTED": "refused",
    "ERROR": "error",
}
PRIORITY = {
    "answer": "answer",
    "explanation": "explain",
    "evidence": "explain",
    "observation": "explain",
    "follow_up": "followup",
}


class CanonicalAgentBridge:
    def __init__(self, supervisor: Supervisor):
        self.supervisor = supervisor

    def respond(self, request: dict, principal: Principal) -> dict:
        request = copy.deepcopy(request)
        validate_canonical("agent-request", request)
        if not {"agent.reply", "context.read"}.issubset(principal.permissions):
            raise AgentError("agent_not_allowed", 403)
        # Do not silently reinterpret proactive/clarify/recover as a normal answer.
        if request["mode"] != "respond" or not request["query"]["is_final"]:
            raise AgentError("unsupported_wire_mode_or_partial_query")
        text = request["query"]["text"]
        duration = request.get("budget_ms", {}).get("total_target_ms", 30000)
        if (
            not text.strip()
            or len(text) > self.supervisor.policy["max_input_chars"]
            or type(duration) is not int
            or not 1000 <= duration <= 30000
        ):
            raise AgentError("unsupported_constraints_or_input")
        # Caller-owned request/trace IDs never become Resolver IDs or snapshot IDs.
        if any(not request[key] or len(request[key]) > 200 for key in ("request_id", "trace_id")):
            raise AgentError("invalid_wire_identifier")
        if self.supervisor.router.route(text).skill_id not in READ_ONLY_SKILLS:
            raise AgentError("wire_action_not_supported", 403)
        snapshot = self.supervisor.context.call("context.get", {"session_id": request["session_id"]})
        validate("context/snapshot.schema.json", snapshot)
        if snapshot["session_id"] != request["session_id"]:
            raise AgentError("context_session_mismatch")
        if principal.subject != "terminal:" + snapshot["terminal_id"]:
            raise AgentError("context_owner_mismatch", 403)
        if datetime.fromisoformat(snapshot["valid_until"]) <= datetime.now(UTC):
            raise AgentError("wire_context_expired", 409)
        # These are assertions about a server snapshot, never Resolver updates.
        expected = {
            "space_id": snapshot["space"]["space_id"],
            "current_exhibit_id": snapshot["exhibit"]["entity_id"],
            "visitor_type": None,  # Resolver has no verified visitor classification.
            "history_turns": len(snapshot["conversation"]["turns"]),
        }
        if any(value != expected[key] for key, value in request["context"].items()):
            raise AgentError("wire_context_mismatch", 409)
        internal = {
            "schema": "museum-agent-request/1.0",
            "request_id": request["request_id"],
            "trace_id": request["trace_id"],
            "session_id": snapshot["session_id"],
            "context_snapshot_id": snapshot["snapshot_id"],
            # A has no confidence field: final text never fabricates ASR confidence.
            "input": {"type": "text", "text": text, "language": request["query"].get("language", "zh-CN")},
            "constraints": {"max_duration_ms": duration},
        }
        # Even with a misrouted tool call, this bridge grants no write permission.
        read_only = Principal(
            principal.subject, principal.permissions - {"device.show", "conversation.stop", "context.write"}
        )
        response = self.supervisor.run(internal, read_only)
        validate("agent/response-plan.schema.json", response)
        if response["session_id"] != request["session_id"]:
            raise AgentError("response_session_mismatch")
        if response["actions"] or response.get("context_updates") or response.get("skill_id") not in READ_ONLY_SKILLS:
            raise AgentError("wire_response_policy_violation")
        return _video_response(request, response)

    def respond_with_plan(self, request: dict, principal: Principal, *, interaction_id: str) -> dict:
        """Canonical 服务形态：agent-response + A 区 2D interaction plan。

        `interaction_id`（INT-XXXX）由调用方持有，桥接不代编；2D 计划的
        `avatar.clips` 恒空——clip 选择属于 A 区 ReviewedClipCatalogue，
        B 区不产素材引用。直连终端（无 A 区编排层）走本方法。
        """
        response = self.respond(request, principal)
        return {
            "response": response,
            "interaction_plan": video_interaction_plan(response, interaction_id=interaction_id),
        }


def _video_response(request: dict, response: dict) -> dict:
    # Allowlist projection: legacy avatar and per-segment motion are discarded.
    segments = [
        {
            "segment_id": f"SEG-{index:02d}",
            "turn_id": request["turn_id"],
            "text": segment["text"],
            "priority": PRIORITY[segment["priority"]],
            "streaming": response["speech"]["streaming"],
            "clip_id": None,
        }
        for index, segment in enumerate(response["speech"]["segments"], start=1)
    ]
    value = {
        "request_id": request["request_id"],
        "trace_id": request["trace_id"],
        "turn_id": request["turn_id"],
        "status": STATUS[response["status"]],
        "skill": response["skill_id"],
        "evidence_refs": list(response["evidence"]["evidence_ids"])
        if response["evidence"]["status"] == "CONFIRMED"
        else [],
        "speech_plan": {
            "segments": segments,
            "streaming": response["speech"]["streaming"],
            "speed": response["speech"].get("speed", 1.0),
            "pause_profile": "natural",
        },
        "avatar_plan": {
            "clip_id": None,
            "emotion_tag": "neutral",
            "gaze_variant": "look_visitor",
            "camera_direction": "front",
        },
        "ui_plan": {"show_subtitle": True, "media_id": None},
    }
    validate_canonical("agent-response", value)
    return value


def video_interaction_plan(response: dict, *, interaction_id: str) -> dict:
    """Build a 2D plan with no fabricated clips, media, or speech timing estimates."""
    validate_canonical("agent-response", response)
    # Clip selection requires an approved catalogue and is not enabled yet.
    if response["avatar_plan"]["clip_id"] is not None or any(
        segment.get("clip_id") is not None for segment in response["speech_plan"]["segments"]
    ):
        raise AgentError("wire_clip_catalogue_required")
    value = {
        "interaction_id": interaction_id,
        "trace_id": response["trace_id"],
        "turn_id": response["turn_id"],
        "turn": {"mode": "respond", "barge_in": True},
        "speech": {
            "segments": copy.deepcopy(response["speech_plan"]["segments"]),
            "speed": response["speech_plan"].get("speed", 1.0),
            "pause_profile": response["speech_plan"].get("pause_profile", "natural"),
        },
        "avatar": {key: response["avatar_plan"][key] for key in ("emotion_tag", "gaze_variant", "camera_direction")},
        "ui": {"subtitle": response.get("ui_plan", {}).get("show_subtitle", True), "media": []},
        "timing": [],
    }
    value["avatar"]["clips"] = []
    validate_canonical("interaction-plan", value)
    return value
