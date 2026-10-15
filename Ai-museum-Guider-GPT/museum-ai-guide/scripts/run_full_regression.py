"""Reproducible local/CI software gates; never installs dependencies or starts production services."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SERVICES = [
    "museum-agent",
    "museum-tool-gateway",
    "museum-context",
    "museum-knowledge",
    "museum-realtime",
    "museum-cms",
    "museum-ops",
]


def run(output: Path, *, require_integrations: bool = False) -> dict:
    output.mkdir(parents=True, exist_ok=True)
    python = sys.executable
    paths = [str(ROOT / "services" / name) for name in SERVICES]
    env = {**os.environ, "MYPYPATH": os.pathsep.join(paths)}
    sources = [str(Path("services") / name / name.replace("-", "_")) for name in SERVICES]
    steps = [
        ("lint", [python, "-m", "ruff", "check", "services", "tests", "scripts"]),
        ("format", [python, "-m", "ruff", "format", "--check", "services", "tests", "scripts"]),
        ("types", [python, "-m", "mypy", *sources]),
        ("pytest", [python, "-m", "pytest", "-o", "addopts=", "-q", "--junitxml=" + str(output / "pytest.xml")]),
        ("evidence", [python, "scripts/run_evidence_golden.py"]),
        (
            "explanation",
            [python, "scripts/run_explanation_regression.py", "--output", str(output / "explanation.json")],
        ),
        ("interaction", [python, "scripts/run_interaction_fixtures.py", "--output", str(output / "interaction.json")]),
        ("exhibition-http", [python, "scripts/exhibition_http_smoke.py", "--output", str(output / "exhibition.json")]),
        ("cms-http", [python, "scripts/cms_http_smoke.py", "--output", str(output / "cms.json")]),
        (
            "ux",
            [
                python,
                "scripts/evaluate_ux.py",
                "tests/fixtures/ux-events.synthetic.json",
                "--output",
                str(output / "ux.json"),
                "--mode",
                "synthetic",
            ],
        ),
    ]
    report: dict = {
        "schema": "museum-regression/0.1",
        "mode": "software-regression",
        "passed": True,
        "steps": [],
        "require_integrations": require_integrations,
        "real_ue5_build": None,
        "real_device_acceptance": None,
        "human_ux_score": None,
    }
    if require_integrations and not all(
        os.getenv(key) for key in ("CONTEXT_TEST_REDIS_URL", "KNOWLEDGE_TEST_POSTGRES_URL")
    ):
        report.update(passed=False, error="isolated Redis/PostgreSQL test URLs required")
        (output / "report.json").write_text(json.dumps(report, indent=2) + "\n")
        return report
    for name, command in steps:
        started = time.monotonic()
        log = output / (name + ".log")
        try:
            with log.open("w") as stream:
                result = subprocess.run(
                    command, cwd=ROOT, env=env, stdout=stream, stderr=subprocess.STDOUT, timeout=180, check=False
                )
            code = result.returncode
        except subprocess.TimeoutExpired:
            code = 124
        status = {"name": name, "exit_code": code, "seconds": round(time.monotonic() - started, 3), "log": log.name}
        report["steps"].append(status)
        if name == "pytest" and code == 0:
            suites = list(ET.parse(output / "pytest.xml").getroot().iter("testsuite"))
            totals = {
                key: sum(int(s.attrib.get(key, 0)) for s in suites)
                for key in ("tests", "skipped", "failures", "errors")
            }
            report["pytest"] = {
                **totals,
                "passed": totals["tests"] - totals["skipped"] - totals["failures"] - totals["errors"],
            }
            if require_integrations and totals["skipped"]:
                status["integration_skips_rejected"] = True
                code = 1
        status["exit_code"] = code
        print(f"{name}: {'PASS' if code == 0 else 'FAIL'}", flush=True)
        if code:
            report["passed"] = False
            break
    (output / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    return report


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=ROOT / "var/regression")
    parser.add_argument("--require-integrations", action="store_true")
    args = parser.parse_args()
    report = run(args.output.resolve(), require_integrations=args.require_integrations)
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
