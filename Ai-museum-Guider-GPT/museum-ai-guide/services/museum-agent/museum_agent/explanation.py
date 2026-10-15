from __future__ import annotations

import copy
import json
import math

from .clients import BusinessGateway
from .contracts import ROOT, AgentError, validate
from .focus import QuestionFocus


def load_policy():
    return json.loads((ROOT / "config/explanation-policy.json").read_text())


class AnswerPlanCompiler:
    """Fetch and verify structured facts. Free-form direct_answer is never rendered."""

    def __init__(self, knowledge: BusinessGateway, policy):
        self.knowledge, self.policy = knowledge, policy

    def compile(self, entity_id: str, focus: QuestionFocus):
        plans = []
        for predicate in focus.predicates:
            plan = self.knowledge.call(
                "answer.plan",
                {
                    "question": focus.question,
                    "entity_id": entity_id,
                    "predicate": predicate,
                    "max_duration_ms": self.policy["default_max_duration_ms"],
                },
            )
            validate("agent/answer-plan.schema.json", plan)
            if plan["entity_id"] != entity_id or plan["focus"] != predicate:
                raise AgentError("answer_scope_mismatch")
            if plan["evidence"]["status"] == "CONFIRMED":
                for fact in plan["facts"]:
                    if fact["predicate"] != predicate or not set(fact["evidence_ids"]).issubset(
                        plan["evidence"]["evidence_ids"]
                    ):
                        raise AgentError("fact_scope_mismatch")
                    check = self.knowledge.call(
                        "claim.verify", {"entity_id": entity_id, "predicate": predicate, "value": fact["value"]}
                    )
                    if check.get("status") != "CONFIRMED" or check.get("supported") is not True:
                        raise AgentError("claim_not_verified")
            plans.append(copy.deepcopy(plan))
        return plans


class WrongPremiseHandler:
    def __init__(self, policy):
        self.policy = policy

    def contradicted(self, fact, focus):
        known = self.policy["premise_values"][fact["predicate"]]
        premise = focus.premises.get(fact["predicate"])
        return premise in known and fact["value"] in known and premise != fact["value"]


class DirectAnswerGenerator:
    def __init__(self, policy):
        self.policy = policy

    def render(self, fact: dict, focus: QuestionFocus):
        predicate, value = fact["predicate"], fact["value"]
        label = self.policy["labels"][predicate]
        corrected = WrongPremiseHandler(self.policy).contradicted(fact, focus)
        text = (
            self.policy["copy"]["premise_correction"].format(focus=label, value=value)
            if corrected
            else self.policy["direct_templates"][predicate].format(value=value)
        )
        return text, corrected


class AnswerLengthController:
    def __init__(self, policy):
        self.policy = policy

    def estimate_ms(self, segments):
        # Conservative deterministic estimate; actual TTS timing is a separate measurement.
        return math.ceil(sum(len(s["text"]) for s in segments) / self.policy["characters_per_second"] * 1000) + sum(
            s["pause_after_ms"] for s in segments
        )

    def fits(self, segments, max_duration_ms):
        return (
            sum(len(s["text"]) for s in segments) <= self.policy["max_speech_chars"]
            and self.estimate_ms(segments) <= max_duration_ms
        )


class RelevanceScorer:
    def __init__(self, policy):
        self.policy = policy

    def score(self, focus: QuestionFocus, facts: list[dict]):
        wanted = set(focus.predicates)
        covered = wanted & {f["predicate"] for f in facts}
        outside = {f["predicate"] for f in facts} - wanted
        score = len(covered) / len(wanted) if wanted else 0.0
        if focus.goal == "cause":
            corrected = {f["predicate"] for f in facts if WrongPremiseHandler(self.policy).contradicted(f, focus)}
            score = 0.5 * len(corrected & wanted) / len(wanted) if wanted else 0.0
        if outside:
            score *= len(covered) / (len(covered) + len(outside))
        label = (
            "OFF_TARGET"
            if not score
            else "ON_TARGET"
            if score >= self.policy["on_target_threshold"]
            else "PARTIALLY_ON_TARGET"
        )
        return {
            "score": round(score, 6),
            "label": label,
            "covered": sorted(covered),
            "missing": sorted(wanted - covered),
            "off_topic": sorted(outside),
        }


class RelevanceGate:
    def __init__(self, policy):
        self.scorer = RelevanceScorer(policy)

    def check(self, focus, facts):
        result = self.scorer.score(focus, facts)
        if facts and (result["label"] == "OFF_TARGET" or result["off_topic"]):
            raise AgentError("off_target_explanation")
        return result


class ConversationalRenderer:
    def __init__(self, policy):
        self.policy = policy

    def segment(self, text, index, priority="answer"):
        return {
            "segment_id": f"explanation-{index}",
            "text": text,
            "priority": priority,
            "pause_after_ms": self.policy["pause_after_ms"],
        }


class ExplanationCompiler:
    def __init__(self, knowledge: BusinessGateway, policy=None):
        self.policy = copy.deepcopy(policy or load_policy())
        self.planner = AnswerPlanCompiler(knowledge, self.policy)
        self.direct = DirectAnswerGenerator(self.policy)
        self.renderer = ConversationalRenderer(self.policy)
        self.length = AnswerLengthController(self.policy)
        self.relevance = RelevanceGate(self.policy)

    def compile(self, entity_id: str, focus: QuestionFocus, *, max_duration_ms=None):
        focus.contract()
        if max_duration_ms is not None and (type(max_duration_ms) is not int or not 1000 <= max_duration_ms <= 30000):
            raise AgentError("invalid_explanation_duration")
        plans = self.planner.compile(entity_id, focus) if not focus.needs_clarification else []
        # Any conflict in the requested scope blocks a confident answer to that request.
        conflict = next((p for p in plans if p["evidence"]["status"] == "CONFLICT"), None)
        state = (
            conflict["evidence"]["status"]
            if conflict
            else next((p["evidence"]["status"] for p in plans if p["evidence"]["status"] != "CONFIRMED"), "UNKNOWN")
        )
        max_duration = min(
            [
                self.policy["default_max_duration_ms"],
                max_duration_ms or self.policy["default_max_duration_ms"],
                *(p["max_duration_ms"] for p in plans),
            ]
        )
        facts: list[dict] = []
        segments: list[dict] = []
        premise_corrections: list[str] = []
        omitted: list[dict] = []
        if not conflict:
            for plan in plans:
                if plan["evidence"]["status"] != "CONFIRMED":
                    continue
                for fact in plan["facts"]:
                    if focus.goal == "cause" and not WrongPremiseHandler(self.policy).contradicted(fact, focus):
                        continue
                    # Avoid topics is enforced for each source plan as well as the question scope.
                    if fact["predicate"] in plan["avoid_topics"] or fact["predicate"] not in focus.predicates:
                        omitted.append({"predicate": fact["predicate"], "reason": "avoid_topic"})
                        continue
                    text, corrected = self.direct.render(fact, focus)
                    if not segments and focus.correction:
                        text = (
                            self.policy["copy"]["correction_ack"].format(focus=self.policy["labels"][fact["predicate"]])
                            + text
                        )
                    candidate = self.renderer.segment(
                        text, len(segments) + 1, "answer" if not segments else "explanation"
                    )
                    if len(facts) >= self.policy["max_facts"] or not self.length.fits(
                        [*segments, candidate], max_duration
                    ):
                        omitted.append({"predicate": fact["predicate"], "reason": "length_or_fact_limit"})
                        continue
                    facts.append(copy.deepcopy(fact))
                    segments.append(candidate)
                    if corrected:
                        premise_corrections.append(fact["predicate"])
        relevance = self.relevance.check(focus, facts)
        status = "SUCCESS" if relevance["label"] == "ON_TARGET" else "PARTIAL_SUCCESS" if facts else "NO_EVIDENCE"
        if conflict:
            segments = [self.renderer.segment(self.policy["copy"]["conflict"], 1)]
        elif focus.needs_clarification:
            status = "NEED_CLARIFICATION"
            segments = [self.renderer.segment(self.policy["copy"]["clarify_focus"], 1)]
        elif focus.goal == "cause":
            if facts:
                status = "PARTIAL_SUCCESS"
                candidate = self.renderer.segment(self.policy["copy"]["cause"], len(segments) + 1, "follow_up")
                if self.length.fits([*segments, candidate], max_duration):
                    segments.append(candidate)
            else:
                status = "UNSUPPORTED"
                segments = [self.renderer.segment(self.policy["copy"]["cause"], 1)]
        elif not facts:
            confirmed = any(p["evidence"]["status"] == "CONFIRMED" for p in plans)
            status = "NEED_CLARIFICATION" if confirmed else "NO_EVIDENCE"
            text = self.policy["copy"]["unrenderable"] if confirmed else self.policy["copy"]["unknown"]
            segments = [self.renderer.segment(text, 1)]
        elif relevance["missing"]:
            omitted_predicates = {item["predicate"] for item in omitted}
            for group, key in (
                (set(relevance["missing"]) - omitted_predicates, "partial"),
                (set(relevance["missing"]) & omitted_predicates, "omitted"),
            ):
                if not group:
                    continue
                text = self.policy["copy"][key].format(focus="、".join(self.policy["labels"][p] for p in sorted(group)))
                candidate = self.renderer.segment(text, len(segments) + 1, "follow_up")
                if self.length.fits([*segments, candidate], max_duration):
                    segments.append(candidate)
        if not self.length.fits(segments, max_duration):
            segments = [self.renderer.segment(self.policy["copy"]["short_fallback"], 1)]
            segments[0]["pause_after_ms"] = 0
            if not self.length.fits(segments, max_duration):
                segments = []
            status = "NEED_CLARIFICATION"
        # Gate facts, not fallback wording. No irrelevant fact survives into speech.
        if facts and relevance["label"] == "OFF_TARGET":
            raise AgentError("off_target_explanation")
        evidence_ids = list(dict.fromkeys(i for fact in facts for i in fact["evidence_ids"]))
        if facts:
            state = "CONFIRMED"
        elif conflict:
            evidence_ids = conflict["evidence"]["evidence_ids"]
        result = {
            "schema": "museum-explanation-plan/0.1",
            "entity_id": entity_id,
            "focus": focus.contract(),
            "facts": facts,
            "speech": {"language": "zh-CN", "streaming": True, "segments": segments},
            "status": status,
            "evidence": {"status": state, "evidence_ids": evidence_ids, "confidence": None},
            "relevance": relevance,
            "estimated_duration_ms": self.length.estimate_ms(segments),
            "max_duration_ms": max_duration,
            "premise_corrections": premise_corrections,
            "omitted_facts": omitted,
            "avoid_topics": [p for p in self.policy["labels"] if p not in focus.predicates],
            "policy_version": self.policy["version"],
        }
        validate("agent/explanation-plan.schema.json", result)
        return result
