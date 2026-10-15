"""Evaluate an operator-provided, privacy-limited event cohort offline."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "services/museum-agent"))
from museum_agent.analytics import analyze, dashboard


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("events", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--slow-ms", type=float, default=2000)
    parser.add_argument("--mode", choices=["synthetic", "operator-observed"], default="synthetic")
    args = parser.parse_args()
    if args.events.stat().st_size > 8_000_000:
        parser.error("event file exceeds 8 MB evaluation limit")
    events = json.loads(args.events.read_text())
    if not isinstance(events, list) or len(events) > 10000:
        parser.error("expected an array of at most 10000 events")
    if args.output.suffix != ".json":
        parser.error("output must end in .json")
    if args.events.resolve() in {args.output.resolve(), args.output.with_suffix(".html").resolve()}:
        parser.error("output would overwrite input")
    report = analyze(events, args.slow_ms)
    report["data_mode"] = args.mode
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    args.output.with_suffix(".html").write_text(dashboard(report))
    print(json.dumps({"event_count": report["event_count"], "report": str(args.output)}))


if __name__ == "__main__":
    main()
