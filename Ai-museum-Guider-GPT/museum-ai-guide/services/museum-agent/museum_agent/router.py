from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass


@dataclass(frozen=True)
class Intent:
    skill_id: str
    predicate: str | None = None
    target: str | None = None
    causal: bool = False


class IntentRouter:
    def __init__(self, policy: dict, focus=None):
        self.policy = policy
        if focus is None:
            from .explanation import load_policy
            from .focus import QuestionFocusExtractor

            focus = QuestionFocusExtractor(policy, load_policy())
        self.focus = focus
        from .exhibition_skills import load_policy

        self.exhibition_policy = load_policy()

    def route(self, text: str) -> Intent:
        text = unicodedata.normalize("NFKC", text).strip()
        control = re.sub(r"^(?:请|麻烦|先)+", "", text)
        for command, action in sorted(self.policy["control_commands"].items(), key=lambda item: -len(item[0])):
            if re.match(r"^" + re.escape(command) + r"(?:[，,。！？!?]|$)", control):
                return Intent("ConversationControl", target=action)
        focus = self.focus.extract(text)
        routing_text = focus.effective_question if focus.correction else text
        for key, skill in (
            ("recommend_keywords", "RecommendNext"),
            ("compare_keywords", "CompareExhibits"),
            ("navigation_keywords", "Navigate"),
        ):
            if any(word in routing_text for word in self.exhibition_policy[key]):
                return Intent(skill)
        facilities = {kind for label, kind in self.policy["facility_keywords"].items() if label in routing_text}
        if facilities:
            return Intent("FacilityQuery", target=next(iter(facilities)) if len(facilities) == 1 else None)
        if any(word in routing_text for word in self.policy["media_keywords"]):
            return Intent(
                "ShowMedia", target="photo" if any(word in routing_text for word in ("照片", "图片")) else None
            )
        if focus.predicates or focus.correction or focus.goal == "cause":
            return Intent(
                "AnswerKnowledgeQuestion",
                predicate=focus.predicates[0] if len(focus.predicates) == 1 else None,
                causal=focus.goal == "cause",
            )
        if any(word in routing_text for word in self.policy["explain_keywords"]):
            return Intent("ExplainExhibit")
        return Intent("Fallback")
