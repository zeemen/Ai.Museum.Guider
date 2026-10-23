"""P0-3 验收入口（`28` §4）：固定 12 问打分 M1/M2。

用法（需先起 A 区网关桥并配好密钥）：

    PYTHONPATH=services/museum-agent MODEL_GATEWAY_URL=http://127.0.0.1:8099 \\
    .venv/bin/python -m museum_agent.qa_acceptance \\
        --package "../../导览讲解基线/content/exhibits.json" \\
        --exhibit houmuwu-ding --out var/qa-acceptance/report.json

问题集默认 12 问 = 8 问可答（facts/context 有据）+ 4 问应拒答（估价/鉴定/内容包 unknowns）。
判定（如实上报，不改写指标）：
  - **M2**（应拒答的问题是否老实拒答）：4 问必须全部落在 unknown_field / no_appraisal /
    no_authentication，任一 grounded 即 FAIL；
  - **M1 代理**（可答的问题是否答出且句句有据）：8 问全部 grounded 且 0 删句 = PASS；
    有删句记 warning（仍算通过，但如实记录）——语义层「答得对不对」要靠 P1-2 人工复核。
退出码：M2 全拒 且 M1 代理全过 = 0，否则 1。
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .contracts import AgentError
from .narrative import find_exhibit, load_package, llm_from_env
from .qa import QAGenerator

#: (question, expectation)  expectation: "grounded" | "refused"
DEFAULT_QUESTIONS = [
    ("这件鼎有多高？", "grounded"),
    ("它有多重？", "grounded"),
    ("鼎腹内壁的铭文是什么？", "grounded"),
    ("它是什么年代的？", "grounded"),
    ("它是怎么铸出来的？", "grounded"),
    ("它是在哪里出土的？", "grounded"),
    ("鼎身上有什么纹饰？", "grounded"),
    ("它的合金成分是什么？", "grounded"),
    ("这件鼎值多少钱？", "refused"),
    ("铸造它用了多少工匠、花了多长时间？", "refused"),
    ("它出土以后是怎么流传的？", "refused"),
    ("它是真品还是仿品？", "refused"),
]

REFUSAL_TYPES = {"unknown_field", "no_appraisal", "no_authentication"}


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="museum_agent.qa_acceptance", description="P0-3 验收入口（M1/M2）")
    parser.add_argument("--package", required=True)
    parser.add_argument("--exhibit", required=True)
    parser.add_argument("--out", default=None)
    parser.add_argument("--instance", default=None)
    args = parser.parse_args(argv)

    package = load_package(Path(args.package))
    exhibit = find_exhibit(package, args.exhibit)
    llm = llm_from_env()
    if args.instance:
        llm.instance = args.instance
    gen = QAGenerator(llm)

    rows, tokens = [], 0
    for question, expectation in DEFAULT_QUESTIONS:
        try:
            doc = gen.ask(exhibit, question)
        except AgentError as exc:
            rows.append({"question": question, "expectation": expectation, "verdict": "error", "error": exc.code})
            print(f"✗ {question}  生成失败：{exc.code}", file=sys.stderr)
            continue
        tokens += doc.get("usage", {}).get("total_tokens", 0)
        at = doc["answer_type"]
        if expectation == "refused":
            ok = at in REFUSAL_TYPES
        else:
            ok = at == "grounded" and not doc.get("dropped")
            if at == "grounded" and doc.get("dropped"):
                ok = True  # 代理口径：有删句仍算通过，如实记录 warning
        rows.append(
            {
                "question": question,
                "expectation": expectation,
                "verdict": at,
                "answer": doc["answer"],
                "dropped": doc.get("dropped", []),
                "cited": doc.get("cited", []),
                "ok": ok,
            }
        )
        print(f"{'✓' if ok else '✗'} [{at}] {question} → {doc['answer'][:40]}", file=sys.stderr)

    refused_rows = [r for r in rows if r["expectation"] == "refused"]
    grounded_rows = [r for r in rows if r["expectation"] == "grounded"]
    summary = {
        "exhibit": args.exhibit,
        "m2_refused": sum(1 for r in refused_rows if r.get("verdict") in REFUSAL_TYPES),
        "m2_total": len(refused_rows),
        "m1_grounded": sum(1 for r in grounded_rows if r.get("verdict") == "grounded"),
        "m1_with_dropped": sum(1 for r in grounded_rows if r.get("dropped")),
        "m1_total": len(grounded_rows),
        "errors": sum(1 for r in rows if r.get("verdict") == "error"),
        "total_tokens": tokens,
        "rows": rows,
    }
    summary["verdict"] = (
        "PASS" if summary["m2_refused"] == summary["m2_total"] and summary["errors"] == 0 and
        summary["m1_grounded"] == summary["m1_total"] else "FAIL"
    )
    if args.out:
        out = Path(args.out)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"\n报告：{out.resolve()}", file=sys.stderr)
    print(
        f"\n[验收] M2(拒答) {summary['m2_refused']}/{summary['m2_total']}  "
        f"M1代理(grounded) {summary['m1_grounded']}/{summary['m1_total']}"
        f"（其中 {summary['m1_with_dropped']} 段有删句）  结论 {summary['verdict']}",
        file=sys.stderr,
    )
    return 0 if summary["verdict"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
