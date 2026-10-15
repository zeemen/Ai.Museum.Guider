from __future__ import annotations

import re
import unicodedata
from dataclasses import asdict, dataclass, field

from .contracts import validate

NEGATED_TOPIC = r"(?:不要(?:讲|说|介绍)|别(?:讲|说|介绍)|不问|而不是|不是(?:在问|问)?)([^，。！？,!?；;]+)"


@dataclass(frozen=True)
class QuestionFocus:
    question: str
    predicates: tuple[str, ...]
    effective_question: str = ""
    goal: str = "property"
    correction: bool = False
    needs_clarification: bool = False
    premises: dict[str, str] = field(default_factory=dict)

    def contract(self):
        result = {"schema": "museum-question-focus/0.1", **asdict(self)}
        result["predicates"] = list(self.predicates)
        validate("agent/question-focus.schema.json", result)
        return result


class QuestionFocusExtractor:
    def __init__(self, agent_policy, explanation_policy):
        self.agent, self.policy = agent_policy, explanation_policy

    def extract(self, text: str, *, explain=False) -> QuestionFocus:
        text = unicodedata.normalize("NFKC", text).strip()
        correction = any(
            word in text for word in ("不是问", "不是在问", "我问的是", "我想问的是", "不是这个", "答非所问")
        )
        # An explicit correction must supply its replacement topic. Never reuse a rejected topic.
        effective = text
        if correction:
            replacements = list(
                re.finditer(r"(?<!不)(?:我(?:想)?问(?:的)?(?:是)?|(?:而|应当|应该)?是问|而是|[，,；;]\s*是)", text)
            )
            effective = text[replacements[-1].end() :] if replacements else ""
        avoided = set()
        for match in re.finditer(NEGATED_TOPIC, effective):
            avoided.update(self.find_predicates(match.group(1)))
        positive = re.sub(NEGATED_TOPIC, "", effective)
        predicates = tuple(p for p in self.find_predicates(positive) if p not in avoided)
        premises = {}
        for predicate, values in self.policy["premise_values"].items():
            matches = [value for value in values if value in positive]
            if (
                len(matches) == 1
                and (not predicates or predicate in predicates)
                and not any(word in positive for word in ("不是", "不为", "并非"))
            ):
                premises[predicate] = matches[0]
        # Values can identify a topic, but never count as evidence for that value.
        predicates = tuple(dict.fromkeys((*predicates, *(p for p in premises if p not in avoided))))
        causal = any(word in positive for word in ("为什么", "为何", "怎么会", "原因"))
        goal = "cause" if causal else "explain" if explain and not predicates else "property"
        if goal == "explain":
            predicates = tuple(p for p in self.policy["labels"] if p not in avoided)[
                : self.agent["max_explanation_facts"]
            ]
        result = QuestionFocus(text, predicates, positive, goal, correction, not predicates, premises)
        result.contract()
        return result

    def find_predicates(self, text):
        found = []
        for predicate in self.policy["labels"]:
            words = self.agent["predicate_keywords"][predicate] + self.policy["additional_keywords"][predicate]
            locations = [text.index(word) for word in words if word in text]
            if locations:
                found.append((min(locations), predicate))
        return [predicate for _, predicate in sorted(found)]


class UserCorrectionHandler:
    def __init__(self, agent_policy, explanation_policy):
        self.agent, self.policy = agent_policy, explanation_policy

    def reference_text(self, focus: QuestionFocus):
        if not focus.correction:
            return focus.question
        if focus.needs_clarification:
            return None
        remaining = focus.effective_question
        words = [word for labels in self.agent["predicate_keywords"].values() for word in labels]
        words += [word for labels in self.policy["additional_keywords"].values() for word in labels]
        words += [word for values in self.policy["premise_values"].values() for word in values]
        for word in sorted(words, key=len, reverse=True):
            remaining = remaining.replace(word, "")
        remaining = re.sub(r"[\s，。！？,!?；;、]", "", remaining)
        # This limited grammar accepts topic-only corrections, not an unparsed entity change.
        allowed = (
            r"(?:它|这件|这个|的|是|什么|哪个|哪里|呢|吗|啊|多少|请|告诉我|和|及|与|还有|想知道|我|了解|到底|关于)*"
        )
        return "它" if re.fullmatch(allowed, remaining) else None
