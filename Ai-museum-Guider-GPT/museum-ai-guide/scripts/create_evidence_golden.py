"""Create 200 synthetic rule cases; not a real museum factual benchmark."""

import json
from pathlib import Path

fields = [
    ("material", "材质", "青铜", "玉石"),
    ("period", "年代", "唐代", "宋代"),
    ("color", "颜色", "绿色", "红色"),
    ("function", "用途", "盛水", "装饰"),
    ("discovery_location", "发现地点", "洛阳", "西安"),
]
scenarios = [
    ("confirmed", "CONFIRMED"),
    ("weak", "PARTIAL"),
    ("inference", "INFERRED"),
    ("conflict", "CONFLICT"),
    ("demo", "UNKNOWN"),
    ("unapproved", "UNKNOWN"),
    ("stale", "UNKNOWN"),
    ("absent", "UNKNOWN"),
]
questions = [
    "这件测试器物的{label}是什么？",
    "资料怎么记载它的{label}？",
    "我想确认它的{label}。",
    "请先告诉我{label}。",
    "关于{label}，能确定吗？",
]
cases = []
for scenario, expected in scenarios:
    for predicate, label, value, other in fields:
        for template in questions:
            cases.append(
                {
                    "case_id": f"golden-{len(cases) + 1:03d}",
                    "scenario": scenario,
                    "expected_status": expected,
                    "question": template.format(label=label),
                    "predicate": predicate,
                    "value": value,
                    "other_value": other,
                }
            )
root = Path(__file__).resolve().parents[1]
(root / "tests/fixtures/knowledge/golden-questions-v0.1.json").write_text(
    json.dumps(
        {"synthetic": True, "purpose": "规则回归，不是馆藏准确率基准", "cases": cases}, ensure_ascii=False, indent=2
    )
    + "\n"
)
