"""Evaluate synthetic rules in disposable SQLite, through permission-checked tools."""

import base64
import io
import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
for service in ("museum-knowledge", "museum-tool-gateway"):
    sys.path.insert(0, str(ROOT / "services" / service))

from docx import Document
from museum_knowledge.database import make_engine, migrate
from museum_knowledge.gateway import KnowledgeGateway
from museum_tool_gateway.gateway import Principal

CURATOR = Principal(
    "synthetic-evaluator",
    frozenset({"knowledge.read", "knowledge.write", "knowledge.ingest", "knowledge.retrieve", "evidence.curate"}),
)


def run_cases():
    fixture = json.loads((ROOT / "tests/fixtures/knowledge/golden-questions-v0.1.json").read_text())
    assert fixture["synthetic"] is True
    engine = make_engine("sqlite://")
    migrate(engine)
    gateway = KnowledgeGateway(engine)
    counts = Counter()
    failures = []
    try:
        for case in fixture["cases"]:
            case_id = case["case_id"]
            scenario = case["scenario"]
            source = {
                "source_id": case_id,
                "title": "合成策展来源模拟，非真实馆藏",
                "source_type": "demo" if scenario == "demo" else "catalog",
                "authority": "A5" if scenario == "weak" else "A1",
                "citation": "合成规则夹具",
                "rights": "仅测试",
                "review_status": "approved",
                "version": 1,
            }
            gateway.execute("source.create", {"payload": source}, CURATOR)
            gateway.execute(
                "entity.create",
                {
                    "payload": {
                        "entity_id": case_id,
                        "name": "合成测试器物",
                        "entity_type": "exhibit",
                        "aliases": [],
                        "source_ids": [case_id],
                    }
                },
                CURATOR,
            )
            text = f"合成规则案例：属性值记为{case['value']}。另一个记录记为{case['other_value']}。"
            doc = Document()
            doc.add_paragraph(text)
            stream = io.BytesIO()
            doc.save(stream)
            gateway.execute(
                "document.ingest",
                {
                    "source_id": case_id,
                    "filename": "synthetic.docx",
                    "content_base64": base64.b64encode(stream.getvalue()).decode(),
                },
                CURATOR,
            )
            chunk = gateway.execute("source.chunks", {"source_id": case_id}, CURATOR)[0]
            gateway.execute("chunk.bind", {"chunk_id": chunk["chunk_id"], "entity_ids": [case_id]}, CURATOR)
            payload = {
                "assertion_id": case_id,
                "entity_id": case_id,
                "predicate": case["predicate"],
                "value": case["value"],
                "source_id": case_id,
                "source_version": 1,
                "chunk_id": chunk["chunk_id"],
                "quote": text,
                "relation": "inferred" if scenario == "inference" else "direct",
                "review_status": "draft" if scenario == "unapproved" else "approved",
            }
            if scenario != "absent":
                gateway.execute("assertion.create", {"payload": payload}, CURATOR)
            if scenario == "conflict":
                gateway.execute(
                    "assertion.create",
                    {"payload": {**payload, "assertion_id": case_id + "-opposite", "value": case["other_value"]}},
                    CURATOR,
                )
            if scenario == "stale":
                gateway.execute("source.replace", {"identifier": case_id, "payload": {**source, "version": 2}}, CURATOR)
            plan = gateway.execute(
                "answer.plan",
                {"question": case["question"], "entity_id": case_id, "predicate": case["predicate"]},
                CURATOR,
            )
            verification = gateway.execute(
                "claim.verify", {"entity_id": case_id, "predicate": case["predicate"], "value": case["value"]}, CURATOR
            )
            actual = plan["evidence"]["status"]
            counts[actual] += 1
            confirmed = case["expected_status"] == "CONFIRMED"
            if (
                actual != case["expected_status"]
                or bool(plan["direct_answer"]) != confirmed
                or bool(plan["facts"]) != confirmed
                or verification["supported"] != confirmed
            ):
                failures.append({"case_id": case_id, "expected": case["expected_status"], "actual": actual})
        return {
            "mode": "synthetic-rule-regression",
            "total": len(fixture["cases"]),
            "passed": len(fixture["cases"]) - len(failures),
            "states": dict(counts),
            "failures": failures,
            "real_museum_accuracy": None,
        }
    finally:
        engine.dispose()


if __name__ == "__main__":
    report = run_cases()
    print(json.dumps(report, ensure_ascii=False, indent=2))
    raise SystemExit(1 if report["failures"] else 0)
