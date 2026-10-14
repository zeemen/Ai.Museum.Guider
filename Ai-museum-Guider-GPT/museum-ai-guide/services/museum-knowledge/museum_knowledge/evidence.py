from __future__ import annotations

import json
from pathlib import Path

from .contracts import ROOT, KnowledgeError
from .evidence_repository import EvidenceRepository
from .repository import normalize


class EvidenceService:
    def __init__(self, repository: EvidenceRepository, policy_path: Path | None = None) -> None:
        self.repository = repository
        self.policy = json.loads((policy_path or ROOT / "config/evidence-policy.json").read_text())
        weights = self.policy["authority_weights"]
        if set(weights) != {f"A{index}" for index in range(1, 8)} or any(
            not 0 <= value <= 1 for value in weights.values()
        ):
            raise ValueError("Invalid evidence policy")
        if not 0 <= self.policy["confirmation_threshold"] <= 1:
            raise ValueError("Invalid evidence threshold")

    def evaluate(self, entity_id: str, predicate: str) -> dict:
        eligible = []
        excluded = []
        for row in self.repository.evidence_rows(entity_id, predicate):
            claim, source = row["assertion"], row["source"]
            reason = None
            if claim["review_status"] != "approved" or source["review_status"] != "approved":
                reason = "unapproved"
            elif source["source_type"] == "demo":
                reason = "demo_source"
            elif claim["source_version"] != source["version"]:
                reason = "stale_source_version"
            elif row["linked_entity"] != entity_id:
                reason = "entity_source_not_linked"
            elif row["bound_entity"] != entity_id:
                reason = "unbound_entity"
            elif claim["quote"] not in row["text"]:
                reason = "missing_quote"
            elif claim["relation"] == "direct" and normalize(claim["value"]) not in normalize(claim["quote"]):
                reason = "unsupported_direct_value"
            if reason:
                excluded.append({"assertion_id": claim["assertion_id"], "reason": reason})
            else:
                eligible.append(
                    {
                        **claim,
                        "support_score": self.policy["authority_weights"][source["authority"]],
                        "citation": source["citation"],
                    }
                )
        direct = [item for item in eligible if item["relation"] == "direct"]
        values = sorted({normalize(item["value"]) for item in direct})
        score = max((item["support_score"] for item in direct), default=0.0)
        if len(values) > 1:
            status = "CONFLICT"
        elif direct:
            status = "CONFIRMED" if score >= self.policy["confirmation_threshold"] else "PARTIAL"
        elif eligible:
            status = "INFERRED"
            score = max(item["support_score"] for item in eligible)
        else:
            status = "UNKNOWN"
        return {
            "status": status,
            "evidence_ids": sorted(item["assertion_id"] for item in (direct or eligible)),
            "support_score": score,
            "policy_version": self.policy["version"],
            "claims": eligible,
            "excluded": excluded,
        }

    @staticmethod
    def verify_gate(gate: dict, value: str) -> dict:
        matched = [item for item in gate["claims"] if normalize(item["value"]) == normalize(value)]
        direct = [item for item in matched if item["relation"] == "direct"]
        if gate["status"] != "CONFLICT" and not direct:
            status = "INFERRED" if matched else "UNKNOWN"
            gate = {
                **gate,
                "status": status,
                "evidence_ids": [item["assertion_id"] for item in matched],
                "support_score": max((item["support_score"] for item in matched), default=0.0),
            }
        return {**gate, "supported": bool(direct) and gate["status"] == "CONFIRMED"}

    def verify(self, entity_id: str, predicate: str, value: str) -> dict:
        return self.verify_gate(self.evaluate(entity_id, predicate), value)

    def plan(self, question: str, entity_id: str, predicate: str, max_duration_ms: int = 15000) -> dict:
        if predicate not in self.policy["predicates"]:
            raise KnowledgeError("unsupported_predicate")
        gate = self.evaluate(entity_id, predicate)
        direct_answer = None
        facts = []
        fallback = self.policy["fallbacks"].get(gate["status"])
        if gate["status"] == "CONFIRMED":
            item = next(item for item in gate["claims"] if item["relation"] == "direct")
            verified = self.verify_gate(gate, item["value"])
            if not verified["supported"]:
                gate = verified
                fallback = self.policy["fallbacks"][gate["status"]]
            else:
                entity = self.repository.get("entity", entity_id)
                direct_answer = f"{entity['name']}的{self.policy['predicates'][predicate]}是{item['value']}。"
                facts = [{"predicate": predicate, "value": item["value"], "evidence_ids": gate["evidence_ids"]}]
        result = {
            "schema": "museum-answer-plan/1.0",
            "question": question,
            "entity_id": entity_id,
            "focus": predicate,
            "direct_answer": direct_answer,
            "facts": facts,
            "evidence": {key: gate[key] for key in ("status", "evidence_ids", "support_score", "policy_version")},
            "fallback": fallback,
            "max_duration_ms": max_duration_ms,
            "avoid_topics": [key for key in self.policy["predicates"] if key != predicate],
        }
        from jsonschema import Draft202012Validator

        schema = json.loads((ROOT / "contracts/agent/answer-plan.schema.json").read_text())
        Draft202012Validator(schema).validate(result)
        return result
