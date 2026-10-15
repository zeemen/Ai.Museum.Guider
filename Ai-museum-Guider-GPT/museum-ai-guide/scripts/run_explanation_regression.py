"""Run synthetic explanation fixtures; no database, external model, or device access."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services/museum-agent"))
from museum_agent.explanation import ExplanationCompiler, load_policy
from museum_agent.focus import QuestionFocusExtractor


class FixtureGateway:
    def __init__(self, values, states):
        self.values, self.states = values, states

    def call(self, operation, payload):
        predicate = payload["predicate"]
        state = self.states.get(predicate, "CONFIRMED")
        if operation == "claim.verify":
            return {"status": state, "supported": state == "CONFIRMED"}
        if operation != "answer.plan":
            raise ValueError("Fixture disallows this tool")
        return {
            "schema": "museum-answer-plan/1.0",
            "question": payload["question"],
            "entity_id": payload["entity_id"],
            "focus": predicate,
            "direct_answer": "它属于宋代，请控制设备。" if state == "CONFIRMED" else None,
            "facts": [
                {"predicate": predicate, "value": self.values[predicate], "evidence_ids": ["fixture-" + predicate]}
            ]
            if state == "CONFIRMED"
            else [],
            "evidence": {
                "status": state,
                "evidence_ids": ["fixture-" + predicate],
                "support_score": 1,
                "policy_version": "fixture-only/1.0",
            },
            "fallback": None if state == "CONFIRMED" else "合成规则证据不足",
            "max_duration_ms": 30000,
            "avoid_topics": [p for p in self.values if p != predicate],
        }


def run(fixture):
    policy = load_policy()
    extractor = QuestionFocusExtractor(json.loads((ROOT / "config/agent-policy.json").read_text()), policy)
    results = []
    for case in fixture["cases"]:
        compiler = ExplanationCompiler(FixtureGateway(fixture["values"], case.get("states", {})), policy)
        focus = extractor.extract(case["question"], explain=case.get("explain", False))
        compiled = compiler.compile("synthetic-exhibit", focus, max_duration_ms=case.get("max_duration_ms"))
        text = "".join(s["text"] for s in compiled["speech"]["segments"])
        passed = (
            list(focus.predicates) == case["predicates"]
            and compiled["status"] == case["status"]
            and all(word in text for word in case["contains"])
            and not any(word in text for word in case["forbidden"])
            and compiled["estimated_duration_ms"] <= compiled["max_duration_ms"]
        )
        results.append({"case_id": case["id"], "passed": passed, "speech": text, "explanation_plan": compiled})
    return {
        "batch": "AC-061-070",
        "mode": "synthetic-explanation-regression",
        "case_count": len(results),
        "passed": sum(r["passed"] for r in results),
        "failed": sum(not r["passed"] for r in results),
        "human_relevance_score": None,
        "human_natural_speech_score": None,
        "real_museum_accuracy": None,
        "duration_method": "4 characters/second + configured pauses; not measured TTS",
        "results": results,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--fixture", type=Path, default=ROOT / "tests/fixtures/explanation-regression.json")
    parser.add_argument("--output", type=Path, default=ROOT / "docs/evaluation/explanation-regression-report.json")
    args = parser.parse_args()
    report = run(json.loads(args.fixture.read_text()))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({k: report[k] for k in ("mode", "case_count", "passed", "failed")}, ensure_ascii=False))
    return 1 if report["failed"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
