from __future__ import annotations

import copy
import json
import threading
import uuid
from datetime import UTC, datetime

from museum_tool_gateway.gateway import Principal, ToolError

from .clients import BusinessGateway
from .contracts import ROOT, AgentError, validate
from .exhibition_skills import ExhibitionSkills
from .explanation import AnswerLengthController, ExplanationCompiler, load_policy
from .focus import QuestionFocusExtractor, UserCorrectionHandler
from .interaction import InteractionDirector
from .router import Intent, IntentRouter
from .tools import MuseumTools

SKILLS = frozenset(
    {
        "ExplainExhibit",
        "AnswerKnowledgeQuestion",
        "FacilityQuery",
        "ShowMedia",
        "ConversationControl",
        "Fallback",
        "Navigate",
        "CompareExhibits",
        "RecommendNext",
    }
)


class SkillRegistry:
    def __init__(self):
        self.handlers = {}

    def register(self, name, handler):
        if name not in SKILLS or name in self.handlers:
            raise AgentError("invalid_skill_registration")
        self.handlers[name] = handler

    def execute(self, intent, request, snapshot, principal):
        result = self.handlers[intent.skill_id](intent, request, snapshot, principal)
        validate("agent/skill-result.schema.json", result)
        if result["skill_id"] != intent.skill_id or result["context_updates"]:
            raise AgentError("invalid_skill_result")
        return result


class ResponseOrchestrator:
    def __init__(self, policy):
        self.policy = policy
        self.explanation_policy = load_policy()
        self.length = AnswerLengthController(self.explanation_policy)
        self.interaction = InteractionDirector()

    def compose(self, request, result):
        validate("agent/skill-result.schema.json", result)
        budget = request.get("constraints", {}).get(
            "max_duration_ms", self.explanation_policy["default_max_duration_ms"]
        )
        if not self.length.fits(result["speech_plan"]["segments"], budget):
            if result["evidence"]["status"] == "CONFIRMED":
                raise AgentError("unbounded_factual_response")
            result = copy.deepcopy(result)
            if result["actions"]:
                result["speech_plan"]["segments"] = []
            else:
                result["status"] = "NEED_CLARIFICATION"
                result["speech_plan"]["segments"] = [
                    {
                        "segment_id": "brief-clarification",
                        "text": self.explanation_policy["copy"]["short_fallback"],
                        "priority": "follow_up",
                        "pause_after_ms": 0,
                    }
                ]
        if (
            result["context_updates"]
            or sum(len(s["text"]) for s in result["speech_plan"]["segments"]) > self.policy["max_speech_chars"]
        ):
            raise AgentError("response_policy_violation")
        if result["evidence"]["status"] == "CONFIRMED" and not result["evidence"]["evidence_ids"]:
            raise AgentError("confirmed_evidence_required")
        for action in result["actions"]:
            if (
                action.get("kind") != "execution_receipt"
                or action.get("tool") not in ("media.show", "conversation.stop")
                or action.get("status") != "EXECUTED"
            ):
                raise AgentError("invalid_action_receipt")
        response = {
            "schema": "museum-response-plan/1.0",
            "response_id": str(uuid.uuid5(uuid.NAMESPACE_URL, request["session_id"] + ":" + request["request_id"])),
            "session_id": request["session_id"],
            "skill_id": result["skill_id"],
            "status": result["status"],
            "speech": result["speech_plan"],
            "avatar": result["avatar_plan"],
            "actions": result["actions"],
            "evidence": result["evidence"],
            "context_updates": [],
        }
        if result.get("follow_up"):
            response["follow_up"] = result["follow_up"]
        validate("agent/response-plan.schema.json", response)
        source_budget = result.get("metrics", {}).get("explanation", {}).get("max_duration_ms", budget)
        return self.interaction.prepare(response, min(budget, source_budget))


class Supervisor:
    def __init__(self, context: BusinessGateway, knowledge: BusinessGateway, tools: MuseumTools, policy=None):
        self.context, self.knowledge, self.tools = context, knowledge, tools
        self.policy = copy.deepcopy(policy or json.loads((ROOT / "config/agent-policy.json").read_text()))
        self.explanation_policy = load_policy()
        self.focus = QuestionFocusExtractor(self.policy, self.explanation_policy)
        self.router = IntentRouter(self.policy, self.focus)
        self.registry = SkillRegistry()
        for name in SKILLS:
            self.registry.register(name, self.skill)
        self.orchestrator = ResponseOrchestrator(self.policy)
        self.receipts: dict[tuple[str, str, str], tuple[str, dict]] = {}
        # Replay guard for every request_id, not only side-effecting ones: a
        # repeated (subject, session, request_id) with a DIFFERENT fingerprint is
        # reuse, never silently executed. Identical fingerprints still flow (the
        # read-only pipeline rechecks evidence on repeat by design); executed
        # side effects stay short-circuited by self.receipts below.
        self.fingerprints: dict[tuple[str, str, str], str] = {}
        self.lock = threading.RLock()

    def result(self, skill, text="", status="SUCCESS", evidence=None, actions=None):
        return {
            "schema": "museum-skill-result/1.0",
            "skill_id": skill,
            "status": status,
            "speech_plan": {
                "language": "zh-CN",
                "streaming": True,
                "segments": (
                    [{"segment_id": "answer-1", "text": text, "priority": "answer", "pause_after_ms": 0}]
                    if text
                    else []
                ),
            },
            "avatar_plan": {"emotion": "neutral", "gesture": "idle", "gaze_target": "visitor"},
            "actions": actions or [],
            "context_updates": [],
            "evidence": evidence or {"status": "UNKNOWN", "evidence_ids": [], "confidence": None},
        }

    def fallback(self, skill, reason="unknown", status="NO_EVIDENCE", evidence=None):
        return self.result(skill, self.policy["fallbacks"][reason], status, evidence)

    def run(self, request, principal: Principal):
        validate("legacy/agent-request-snapshot.schema.json", request)
        if "agent.reply" not in principal.permissions:
            raise AgentError("agent_not_allowed", 403)
        constraints = request.get("constraints", {})
        duration = constraints.get("max_duration_ms", 30000)
        if (
            len(request["input"].get("text", "")) > self.policy["max_input_chars"]
            or set(constraints) - {"max_duration_ms"}
            or type(duration) is not int
            or not 1000 <= duration <= 30000
        ):
            raise AgentError("unsupported_constraints_or_input")
        session_id = request["session_id"]
        # The authenticated context gateway enforces terminal ownership before every operation.
        live = self.context.call("context.get", {"session_id": session_id})
        if live["session_id"] != session_id:
            raise AgentError("context_session_mismatch")
        if principal.subject != "terminal:" + live["terminal_id"]:
            raise AgentError("context_owner_mismatch", 403)
        intent = self.router.route(request["input"].get("text", ""))
        with self.lock:
            cache_key = (principal.subject, session_id, request["request_id"])
            fingerprint = json.dumps(request, sort_keys=True, ensure_ascii=False)
            seen = self.fingerprints.get(cache_key)
            if seen is not None and seen != fingerprint:
                raise AgentError("request_id_reused", 409)
            if cache_key in self.receipts:
                _previous, response = self.receipts[cache_key]
                return copy.deepcopy(response)
            if len(self.fingerprints) >= 4096:
                # Oldest fingerprint may age out: this only weakens reuse
                # detection for long-gone requests, never replays a side effect
                # (executed actions stay receipted and short-circuited).
                self.fingerprints.pop(next(iter(self.fingerprints)))
            self.fingerprints[cache_key] = fingerprint
            if len(self.receipts) >= 1024 and intent.skill_id in ("ShowMedia", "ConversationControl"):
                raise AgentError("receipt_capacity_exceeded", 503)
            snapshot = self.context.call(
                "snapshot.get", {"session_id": session_id, "snapshot_id": request["context_snapshot_id"]}
            )
            if snapshot["session_id"] != session_id or snapshot["snapshot_id"] != request["context_snapshot_id"]:
                raise AgentError("context_snapshot_mismatch")
            input_ = request["input"]
            if input_["type"] not in ("text", "voice") or input_.get("language", "zh-CN") not in ("zh-CN", "zh"):
                result = self.fallback("Fallback", "unsupported", "UNSUPPORTED")
            elif input_["type"] == "voice" and (
                input_.get("is_final") is False
                or (input_.get("asr_confidence") or 0) < self.policy["minimum_asr_confidence"]
            ):
                result = self.fallback("Fallback", "asr", "NEED_CLARIFICATION")
            elif (
                datetime.fromisoformat(snapshot["valid_until"]) <= datetime.now(UTC)
                and intent.skill_id != "ConversationControl"
            ):
                result = self.fallback(intent.skill_id, "clarify", "NEED_CLARIFICATION")
            else:
                try:
                    result = self.registry.execute(intent, request, snapshot, principal)
                except (ToolError, AgentError) as exc:
                    result = self.fallback(
                        intent.skill_id,
                        "not_allowed" if exc.status == 403 else "tool_failed",
                        "NOT_ALLOWED" if exc.status == 403 else "TOOL_FAILED",
                    )
            response = self.orchestrator.compose(request, result)
            if response["actions"]:
                if len(self.receipts) >= 1024:
                    # Never evict an executed receipt and accidentally replay its side effect.
                    raise AgentError("receipt_capacity_exceeded", 503)
                self.receipts[cache_key] = (fingerprint, copy.deepcopy(response))
            return response

    def entity(self, request, snapshot):
        reference = self.context.call(
            "reference.resolve_snapshot",
            {
                "session_id": request["session_id"],
                "snapshot_id": snapshot["snapshot_id"],
                "text": request["input"]["text"],
            },
        )
        ids = reference.get("entity_ids", [])
        if (
            reference.get("snapshot_id") != snapshot["snapshot_id"]
            or reference.get("status") != "resolved"
            or len(ids) != 1
        ):
            return None
        exhibit = self.knowledge.call("exhibit.get", {"identifier": ids[0]})
        if (
            exhibit["museum_id"] != snapshot["space"]["museum_id"]
            or exhibit["gallery_id"] != snapshot["space"]["gallery_id"]
        ):
            raise AgentError("exhibit_outside_scope", 403)
        return ids[0]

    def explain(self, name, request, snapshot, entity_id):
        focus = self.focus.extract(request["input"]["text"], explain=name == "ExplainExhibit")
        compiled = ExplanationCompiler(self.knowledge, self.explanation_policy).compile(
            entity_id, focus, max_duration_ms=request.get("constraints", {}).get("max_duration_ms")
        )
        result = self.result(name, status=compiled["status"], evidence=compiled["evidence"])
        result["speech_plan"] = compiled["speech"]
        result["metrics"] = {"explanation": compiled}
        if compiled["focus"]["goal"] == "cause":
            result["follow_up"] = {"kind": "missing_causal_evidence"}
        elif compiled["relevance"]["missing"]:
            result["follow_up"] = {"kind": "clarify_focus", "predicates": compiled["relevance"]["missing"]}
        return result

    def skill(self, intent: Intent, request, snapshot, principal):
        name = intent.skill_id
        if name in ("Navigate", "CompareExhibits", "RecommendNext"):
            return ExhibitionSkills(self).run(name, request, snapshot, principal)
        scoped = {key: snapshot["space"][key] for key in ("museum_id", "gallery_id")}
        if name == "Fallback":
            return self.fallback(name, "unsupported", "UNSUPPORTED")
        if name == "ConversationControl":
            if intent.target != "stop":
                return self.fallback(name, "unsupported", "UNSUPPORTED")
            self.tools.call("conversation.stop", {"session_id": request["session_id"]}, principal)
            return self.result(
                name, actions=[{"kind": "execution_receipt", "tool": "conversation.stop", "status": "EXECUTED"}]
            )
        if name == "FacilityQuery":
            if not intent.target:
                return self.fallback(name, "clarify", "NEED_CLARIFICATION")
            if self.tools.exhibition is not None:
                return ExhibitionSkills(self).facility(request, snapshot, principal, intent.target)
            found = self.tools.call("facility.query", {**scoped, "kind": intent.target}, principal)
            if len(found["items"]) != 1:
                return self.fallback(name)
            answer = found["items"][0]["answer"]
            return self.result(name, answer, "PARTIAL_SUCCESS" if found["demo"] else "SUCCESS")
        focus = self.focus.extract(request["input"]["text"], explain=name == "ExplainExhibit")
        if name in ("ExplainExhibit", "AnswerKnowledgeQuestion") and focus.needs_clarification:
            return self.result(name, self.explanation_policy["copy"]["clarify_focus"], "NEED_CLARIFICATION")
        entity_request = request
        if focus.correction and focus.predicates:
            reference_text = UserCorrectionHandler(self.policy, self.explanation_policy).reference_text(focus)
            if reference_text is None:
                return self.fallback(name, "clarify", "NEED_CLARIFICATION")
            entity_request = copy.deepcopy(request)
            entity_request["input"]["text"] = reference_text
        entity_id = self.entity(entity_request, snapshot)
        if not entity_id:
            return self.fallback(name, "clarify", "NEED_CLARIFICATION")
        if name == "ShowMedia":
            if intent.target != "photo":
                return self.fallback(name, "unsupported", "UNSUPPORTED")
            found = self.tools.call("media.list", {**scoped, "entity_id": entity_id, "kind": "photo"}, principal)
            if len(found["items"]) != 1:
                return self.fallback(name)
            media_id = found["items"][0]["media_id"]
            self.tools.call(
                "media.show",
                {
                    **scoped,
                    "entity_id": entity_id,
                    "media_id": media_id,
                    "session_id": request["session_id"],
                    "request_id": request["request_id"],
                },
                principal,
            )
            return self.result(
                name,
                "图片已显示。",
                actions=[
                    {"kind": "execution_receipt", "tool": "media.show", "status": "EXECUTED", "media_id": media_id}
                ],
            )
        return self.explain(name, request, snapshot, entity_id)
