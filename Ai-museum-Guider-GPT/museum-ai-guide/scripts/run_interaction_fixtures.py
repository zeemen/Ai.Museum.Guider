"""Generate and validate synthetic avatar plans without UE5, TTS, or device access."""

from __future__ import annotations

import argparse
import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services/museum-agent"))
from museum_agent.interaction import InteractionDirector, InteractionPlayback


def run(fixture):
    results = []
    for case in fixture["cases"]:
        actions = (
            [{"kind": "execution_receipt", "tool": case["action"], "status": "EXECUTED"}] if case.get("action") else []
        )
        source = {
            "schema": "museum-response-plan/1.0",
            "session_id": "fixture-session",
            "response_id": case["id"],
            "skill_id": "ExplainExhibit",
            "status": case["status"],
            "speech": {
                "language": "zh-CN",
                "streaming": True,
                "segments": [{"segment_id": "s1", "text": case["text"], "priority": "answer", "pause_after_ms": 180}],
            },
            "avatar": {"emotion": "neutral", "gesture": "idle", "gaze_target": "visitor"},
            "actions": actions,
            "evidence": {
                "status": case["evidence"],
                "evidence_ids": ["synthetic-assertion"] if case["evidence"] == "CONFIRMED" else [],
                "confidence": None,
            },
            "context_updates": [],
        }
        director = InteractionDirector(layout=case.get("layout"))
        prepared = director.prepare(source)
        plan = director.plan(prepared)
        ET.fromstring(plan["speech_markup"]["value"])
        playback = InteractionPlayback("fixture-session")
        playback.expect(case["id"])
        playback.start(plan)
        playback.advance(case["id"], 0)
        playback.interrupt(case["id"])
        passed = (
            prepared["status"] == case["expected_status"]
            and prepared["avatar"]["emotion"] == case["emotion"]
            and prepared["avatar"]["gesture"] == case["gesture"]
            and not playback.pending
            and not playback.captions
            and prepared["actions"] == source["actions"]
            and plan["duration_ms"] <= 30000
        )
        results.append({"case_id": case["id"], "passed": passed, "response": prepared, "interaction_plan": plan})
    return {
        "batch": "AC-071-080",
        "mode": "synthetic-avatar-protocol-fixtures",
        "case_count": len(results),
        "passed": sum(r["passed"] for r in results),
        "failed": sum(not r["passed"] for r in results),
        "ue5_build": None,
        "real_avatar_naturalness": None,
        "real_tts_timing": None,
        "physical_direction_accuracy": None,
        "results": results,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--fixture", type=Path, default=ROOT / "tests/fixtures/avatar-interactions.json")
    parser.add_argument("--output", type=Path, default=ROOT / "docs/evaluation/avatar-interaction-report.json")
    args = parser.parse_args()
    report = run(json.loads(args.fixture.read_text()))
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({key: report[key] for key in ("mode", "case_count", "passed", "failed")}))
    return int(bool(report["failed"]))


if __name__ == "__main__":
    raise SystemExit(main())
