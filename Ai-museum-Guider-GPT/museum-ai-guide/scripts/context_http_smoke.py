"""Two disposable HTTP services against a configured Redis; never flush existing Redis data."""

import argparse
import json
import math
import os
import secrets
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from uuid import uuid4

import httpx
import redis

ROOT = Path(__file__).resolve().parents[1]
for service in ("museum-context", "museum-knowledge", "museum-tool-gateway"):
    sys.path.insert(0, str(ROOT / "services" / service))

from museum_knowledge.database import make_engine, migrate


def free_port():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


def wait_ready(client, process):
    for _ in range(100):
        if process.poll() is not None:
            raise RuntimeError("Demo service exited during startup")
        try:
            if client.get("/health").status_code == 200:
                return
        except httpx.ConnectError:
            time.sleep(0.05)
    raise RuntimeError("Demo service startup timed out")


def smoke(redis_url):
    namespace = "ac041-smoke-" + uuid4().hex
    redis_client = redis.Redis.from_url(redis_url, decode_responses=True, socket_timeout=2)
    redis_client.ping()
    processes = []
    session_id = None
    with tempfile.TemporaryDirectory(prefix="museum-context-http-") as directory:
        database = f"sqlite:///{directory}/knowledge.db"
        engine = make_engine(database)
        migrate(engine)
        engine.dispose()
        write_key, read_key, terminal_key = (secrets.token_urlsafe(32) for _ in range(3))
        knowledge_port, context_port = free_port(), free_port()
        shared = {
            **os.environ,
            "PYTHONPATH": "services/museum-context:services/museum-knowledge:services/museum-tool-gateway",
        }
        try:
            knowledge_env = {
                **shared,
                "KNOWLEDGE_DATABASE_URL": database,
                "KNOWLEDGE_WRITE_API_KEY": write_key,
                "KNOWLEDGE_READ_API_KEY": read_key,
                "KNOWLEDGE_PORT": str(knowledge_port),
                "RAGFLOW_BASE_URL": "",
            }
            knowledge_process = subprocess.Popen(
                [sys.executable, "-m", "museum_knowledge.api"],
                env=knowledge_env,
                cwd=ROOT,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            processes.append(knowledge_process)
            with httpx.Client(base_url=f"http://127.0.0.1:{knowledge_port}", timeout=5, trust_env=False) as knowledge:
                wait_ready(knowledge, knowledge_process)
                bundle = json.loads((ROOT / "tests/fixtures/knowledge/demo-bundle.json").read_text())
                response = knowledge.post(
                    "/v1/tools/bundle.import", json={"bundle": bundle}, headers={"Authorization": f"Bearer {write_key}"}
                )
                response.raise_for_status()
            context_env = {
                **shared,
                "REDIS_URL": redis_url,
                "CONTEXT_PORT": str(context_port),
                "CONTEXT_REDIS_NAMESPACE": namespace,
                "KNOWLEDGE_BASE_URL": f"http://127.0.0.1:{knowledge_port}",
                "KNOWLEDGE_READ_API_KEY": read_key,
                "CONTEXT_TERMINAL_REGISTRY": str(ROOT / "config/terminal-bindings.demo.json"),
                "CONTEXT_TERMINAL_KEYS": json.dumps({"demo-terminal": terminal_key}),
                "CONTEXT_AUDIT_API_KEY": "",
            }
            context_process = subprocess.Popen(
                [sys.executable, "-m", "museum_context.api"],
                env=context_env,
                cwd=ROOT,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            processes.append(context_process)
            with httpx.Client(base_url=f"http://127.0.0.1:{context_port}", timeout=5, trust_env=False) as context:
                wait_ready(context, context_process)

                def call(operation, payload):
                    response = context.post(
                        f"/v1/tools/{operation}", json=payload, headers={"Authorization": f"Bearer {terminal_key}"}
                    )
                    response.raise_for_status()
                    return response.json()["data"]

                assert context.post("/v1/tools/session.open", json={"terminal_id": "demo-terminal"}).status_code == 401
                initial = call("session.open", {"terminal_id": "demo-terminal"})
                session_id = initial["session_id"]
                first = call(
                    "exhibit.select", {"session_id": session_id, "entity_id": "demo-exhibit-01", "expected_revision": 1}
                )
                assert call("reference.resolve", {"session_id": session_id, "text": "它为什么这么长？"})[
                    "entity_ids"
                ] == ["demo-exhibit-01"]
                second = call(
                    "exhibit.select",
                    {"session_id": session_id, "entity_id": "demo-exhibit-02", "expected_revision": first["revision"]},
                )
                assert call("reference.resolve", {"session_id": session_id, "text": "它和刚才那个有什么区别？"})[
                    "entity_ids"
                ] == ["demo-exhibit-02", "demo-exhibit-01"]
                turn = call(
                    "conversation.append",
                    {
                        "session_id": session_id,
                        "turn_id": "smoke-turn",
                        "context_snapshot_id": first["snapshot_id"],
                        "user_text": "它为什么这么长？",
                        "assistant_text": "仅有虚构演示资料，无法作真实讲解。",
                        "expected_revision": second["revision"],
                    },
                )
                assert turn["conversation"]["turns"][0]["entity_id"] == "demo-exhibit-01"
                assert call("context.replay", {"session_id": session_id})["verified"]
                values = []
                for _ in range(50):
                    started = time.perf_counter()
                    live = call("context.get", {"session_id": session_id})
                    values.append((time.perf_counter() - started) * 1000)
                    assert live["exhibit"]["entity_id"] == "demo-exhibit-02"
                values.sort()
                p95 = values[math.ceil(len(values) * 0.95) - 1]
                return {
                    "mode": "synthetic-local-http",
                    "redis_version": redis_client.info("server")["redis_version"],
                    "standalone_services": 2,
                    "touch_followup_comparison_replay": "PASS",
                    "samples": len(values),
                    "context_query_p50_ms": round(values[math.ceil(len(values) * 0.5) - 1], 3),
                    "context_query_p95_ms": round(p95, 3),
                    "fixture_query_target_met": p95 < 50,
                    "real_entity_resolution_accuracy": None,
                }
        finally:
            for process in reversed(processes):
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=2)
            if session_id:
                redis_client.delete(f"{namespace}:{{{session_id}}}:state", f"{namespace}:{{{session_id}}}:history")
            redis_client.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--redis-url", default=os.getenv("CONTEXT_TEST_REDIS_URL", "redis://127.0.0.1:6379/0"))
    args = parser.parse_args()
    print(json.dumps(smoke(args.redis_url), ensure_ascii=False, indent=2))
