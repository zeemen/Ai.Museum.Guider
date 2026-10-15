"""Isolated CMS → actual HTTP → Knowledge → SQLite integration, synthetic content only."""

from __future__ import annotations

import argparse
import base64
import io
import json
import socket
import sys
import tempfile
import threading
import time
from contextlib import contextmanager
from pathlib import Path

import httpx
import uvicorn
from docx import Document

ROOT = Path(__file__).resolve().parents[1]
for service in ("museum-cms", "museum-agent", "museum-knowledge", "museum-tool-gateway"):
    sys.path.insert(0, str(ROOT / "services" / service))
from museum_cms.api import create_app as cms_app
from museum_cms.client import KnowledgeClient
from museum_cms.service import ConsoleGateway, DeviceRegistry, Operator, QuestionJournal
from museum_knowledge.api import create_app as knowledge_app
from museum_knowledge.database import make_engine, migrate


@contextmanager
def serve(app):
    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    server = uvicorn.Server(uvicorn.Config(app, log_level="error"))
    thread = threading.Thread(target=lambda: server.run(sockets=[listener]), daemon=True)
    thread.start()
    try:
        deadline = time.monotonic() + 5
        while not server.started:
            if not thread.is_alive() or time.monotonic() >= deadline:
                raise RuntimeError("test service failed to start")
            time.sleep(0.01)
        yield f"http://127.0.0.1:{listener.getsockname()[1]}"
    finally:
        server.should_exit = True
        thread.join(timeout=5)
        listener.close()


def run():
    with tempfile.TemporaryDirectory(prefix="museum-cms-test-") as directory:
        engine = make_engine("sqlite:///" + str(Path(directory) / "knowledge.db"))
        migrate(engine)
        try:
            with serve(knowledge_app(engine, "test-write", "test-read")) as knowledge_url:
                reader, writer = (
                    KnowledgeClient(knowledge_url, "test-read"),
                    KnowledgeClient(knowledge_url, "test-write"),
                )
                try:
                    gateway = ConsoleGateway(
                        reader,
                        writer,
                        questions=QuestionJournal(),
                        devices=DeviceRegistry(["screen"]),
                        release=json.loads((ROOT / "config/release.demo.json").read_text()),
                    )
                    operators = {
                        "editor": Operator("test-editor", "editor"),
                        "curator": Operator("test-curator", "curator"),
                        "viewer": Operator("test-viewer", "viewer"),
                        "screen": Operator("test-screen", "device", "screen"),
                    }
                    with (
                        serve(cms_app(gateway, operators)) as url,
                        httpx.Client(base_url=url, trust_env=False) as client,
                    ):

                        def call(operation, payload=None, role="editor"):
                            response = client.post(
                                "/v1/tools/" + operation,
                                json=payload or {},
                                headers={"Authorization": "Bearer test-" + role},
                            )
                            response.raise_for_status()
                            return response.json()["data"]

                        assert client.get("/").status_code == 200
                        assert client.get("/assets/app.js").status_code == 200
                        assert client.post("/v1/tools/source.list", json={}).status_code == 401
                        source = {
                            "source_id": "synthetic-source",
                            "title": "Synthetic CMS fixture",
                            "source_type": "catalog",
                            "authority": "A1",
                            "citation": "self-created test document",
                            "rights": "test only",
                            "review_status": "draft",
                            "version": 1,
                        }
                        call("source.create", {"payload": source})
                        approved = {**source, "version": 2, "review_status": "approved"}
                        call("source.review", {"payload": approved, "expected": source}, "curator")
                        call(
                            "entity.create",
                            {
                                "payload": {
                                    "entity_id": "fixture",
                                    "name": "合成展品",
                                    "entity_type": "exhibit",
                                    "aliases": [],
                                    "source_ids": ["synthetic-source"],
                                }
                            },
                        )
                        doc, buffer = Document(), io.BytesIO()
                        doc.add_paragraph("合成展品材质为青铜。")
                        doc.save(buffer)
                        call(
                            "document.ingest",
                            {
                                "source_id": "synthetic-source",
                                "filename": "fixture.docx",
                                "content_base64": base64.b64encode(buffer.getvalue()).decode(),
                            },
                        )
                        chunk = call("source.chunks", {"source_id": "synthetic-source"}, "viewer")[0]
                        call("chunk.bind", {"chunk_id": chunk["chunk_id"], "entity_ids": ["fixture"]})
                        call(
                            "assertion.create",
                            {
                                "payload": {
                                    "assertion_id": "fixture-assertion",
                                    "entity_id": "fixture",
                                    "predicate": "material",
                                    "value": "青铜",
                                    "source_id": "synthetic-source",
                                    "source_version": 2,
                                    "chunk_id": chunk["chunk_id"],
                                    "quote": "材质为青铜",
                                    "relation": "direct",
                                    "review_status": "draft",
                                }
                            },
                        )
                        review = {"assertion_id": "fixture-assertion", "review_status": "approved"}
                        denied = client.post(
                            "/v1/tools/assertion.review", json=review, headers={"Authorization": "Bearer test-editor"}
                        )
                        assert denied.status_code == 403
                        call("assertion.review", review, "curator")
                        query = {"entity_id": "fixture", "predicate": "material"}
                        assert call("evidence.evaluate", query, "viewer")["status"] == "CONFIRMED"
                        call("assertion.review", {**review, "review_status": "rejected"}, "curator")
                        assert call("evidence.evaluate", query, "viewer")["status"] == "UNKNOWN"
                        events = json.loads((ROOT / "tests/fixtures/ux-events.synthetic.json").read_text())
                        call("ux.import", {"events": events, "mode": "synthetic"})
                        assert call("ux.report", role="viewer")["event_count"] == 43
                        assert (
                            call("conversation.replay", {"session_id": "synthetic_session_0"}, "viewer")["execution"]
                            is False
                        )
                        call(
                            "device.heartbeat",
                            {"device_id": "screen", "state": "ready", "release_id": "test-release"},
                            "screen",
                        )
                        assert call("device.list", role="viewer")["items"][0]["heartbeat_status"] == "fresh"
                        assert call("release.get", role="viewer")["environment"] == "development"
                        return {
                            "batch": "AC-101-110",
                            "mode": "synthetic-sqlite-two-loopback-http-services",
                            "editor_upload_binding_review": "PASS",
                            "editor_approval_denied": True,
                            "approved_evidence": "CONFIRMED",
                            "revoked_evidence": "UNKNOWN",
                            "event_import_count": 43,
                            "non_executing_replay": True,
                            "device_heartbeat": "fresh",
                            "real_device_verification": None,
                            "production_deployment": None,
                        }
                finally:
                    reader.close()
                    writer.close()
        finally:
            engine.dispose()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=ROOT / "docs/evaluation/cms-http-report.json")
    args = parser.parse_args()
    report = run()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps(report))


if __name__ == "__main__":
    main()
