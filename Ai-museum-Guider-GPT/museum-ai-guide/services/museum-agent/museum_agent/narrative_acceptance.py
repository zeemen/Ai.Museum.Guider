"""P0-2 验收入口（`28` §4）：一条命令跑完 3 件展品 × 3 受众并出汇总报告。

用法（需先起 A 区网关桥并配好密钥）：

    cd museum-realtime && DEEPSEEK_API_KEY=sk-xxx npm run gateway:serve   # 终端 1
    cd museum-ai-guide && \\
    PYTHONPATH=services/museum-agent MODEL_GATEWAY_URL=http://127.0.0.1:8099 \\
    .venv/bin/python -m museum_agent.narrative_acceptance \\
        --package "../../导览讲解基线/content/exhibits.json" \\
        --out var/narrative-acceptance/report.json

判定（与 `28` §4 一致，逐段独立判）：
  - **M3**：claims_per_minute ≥ 6（每 60 秒 ≥6 条可核对事实）；
  - **M4 代理**：concrete_refs ≥ 2（自动代理，仍需人工复核）；
  - **长度**：length_ok（成稿不含标点字数落在目标 ±25%）。

退出码：全部通过 = 0；任一失败 = 1（**不靠改写指标凑数**，失败就是失败）。
报告 JSON 落盘 `--out`，逐段产物落盘同目录 `<exhibit>_<audience>.json`。
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .contracts import AgentError
from .narrative import AUDIENCES, NarrativeComposer, find_exhibit, load_package, llm_from_env

DEFAULT_AUDIENCES = AUDIENCES


def _run_one(composer: NarrativeComposer, exhibit: dict, audience: str, target_seconds: int) -> dict:
    result = composer.compose(exhibit, audience, target_seconds)
    doc = result.document
    return {
        "exhibit_id": doc["exhibit_id"],
        "exhibit_name": doc["exhibit_name"],
        "audience": audience,
        "attempts": doc["attempts"],
        "metrics": doc["metrics"],
        "dropped": doc["dropped"],
        "usage": doc.get("usage", {}),
        "trace": doc.get("trace", {}),
    }


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(prog="museum_agent.narrative_acceptance", description="P0-2 验收入口")
    parser.add_argument("--package", required=True, help="内容包 json 路径")
    parser.add_argument("--out", default=None, help="汇总报告 json 落盘路径（逐段产物写同目录）")
    parser.add_argument("--audiences", default=",".join(DEFAULT_AUDIENCES), help="逗号分隔，默认全部")
    parser.add_argument("--target-seconds", type=int, default=100)
    parser.add_argument("--instance", default=None, help="覆盖 GUIDE_LLM_INSTANCE")
    args = parser.parse_args(argv)

    audiences = [a.strip() for a in args.audiences.split(",") if a.strip()]
    unknown = [a for a in audiences if a not in AUDIENCES]
    if unknown:
        parser.error(f"未知受众：{unknown}（可选 {list(AUDIENCES)}）")

    package = load_package(Path(args.package))
    llm = llm_from_env()
    if args.instance:
        llm.instance = args.instance
    composer = NarrativeComposer(llm)

    out_dir = Path(args.out).parent if args.out else None
    if out_dir:
        out_dir.mkdir(parents=True, exist_ok=True)

    rows, failures, tokens = [], [], 0
    for exhibit in package["exhibits"]:
        for audience in audiences:
            label = f"{exhibit.get('exhibit_id')} / {audience}"
            try:
                row = _run_one(composer, exhibit, audience, args.target_seconds)
            except AgentError as exc:
                # 单段失败（如整稿拒收）不中断验收 —— 本身就是一条失败记录
                failures.append({"label": label, "error": exc.code})
                print(f"✗ {label}  生成失败：{exc.code}", file=sys.stderr)
                continue
            tokens += row.get("usage", {}).get("total_tokens", 0)
            m = row["metrics"]
            ok = m["m3_ok"] and m["m4_proxy_ok"] and m["length_ok"]
            if not ok:
                failures.append({"label": label, "metrics": m})
            rows.append(row)
            if out_dir:
                (out_dir / f"{row['exhibit_id']}_{audience}.json").write_text(
                    json.dumps(row, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
                )
            print(
                f"{'✓' if ok else '✗'} {label}  "
                f"{m['char_count']}/{m['target_chars']} 字（{m['length_ratio']:.2f}）  "
                f"{m['claims_per_minute']}/min  attempts={row['attempts']}  "
                f"删句 {m['dropped_sentences']}",
                file=sys.stderr,
            )

    total = len(rows)
    summary = {
        "package": str(Path(args.package).resolve()),
        "instance": getattr(llm, "instance", None),
        "target_seconds": args.target_seconds,
        "total_segments": total,
        "generated_errors": failures,
        "m3_pass": sum(1 for r in rows if r["metrics"]["m3_ok"]),
        "m4_pass": sum(1 for r in rows if r["metrics"]["m4_proxy_ok"]),
        "length_pass": sum(1 for r in rows if r["metrics"]["length_ok"]),
        "total_tokens": tokens,
        "segments": rows,
    }
    summary["verdict"] = (
        "PASS" if total > 0 and not failures else "FAIL"
    )
    report = json.dumps(summary, ensure_ascii=False, indent=2)
    if args.out:
        Path(args.out).write_text(report + "\n", encoding="utf-8")
        print(f"\n报告：{Path(args.out).resolve()}", file=sys.stderr)

    print(
        f"\n[验收] M3 {summary['m3_pass']}/{total}  M4 {summary['m4_pass']}/{total}  "
        f"长度 {summary['length_pass']}/{total}  tokens={tokens}  "
        f"结论 {summary['verdict']}",
        file=sys.stderr,
    )
    return 0 if summary["verdict"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
