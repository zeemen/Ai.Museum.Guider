"""Synthetic SQLite + canonical Context + actual loopback HTTP device integration."""

from __future__ import annotations

import argparse
import copy
import hashlib
import json
import socket
import sys
import tempfile
import threading
import time
from pathlib import Path

import uvicorn
from sqlalchemy import create_engine

ROOT = Path(__file__).resolve().parents[1]
for service in ("museum-agent", "museum-tool-gateway", "museum-context"):
    sys.path.insert(0, str(ROOT / "services" / service))
from museum_agent.devices import HTTPDeviceSink, create_device_app
from museum_agent.tools import MuseumTools
from museum_context.gateway import ContextGateway
from museum_context.resolver import ContextResolver
from museum_context.store import MemoryContextStore
from museum_tool_gateway.exhibition import ExhibitionGateway, SQLCatalogueStore, migrate
from museum_tool_gateway.gateway import Principal, ToolError


def run():
    registry = json.loads((ROOT / "config/exhibition.demo.json").read_text())
    scope = {"museum_id": "demo-museum", "gallery_id": "demo-gallery"}
    actor = Principal(
        "terminal:demo-terminal",
        frozenset(
            {
                "exhibition.read",
                "facility.read",
                "media.read",
                "device.show",
                "context.read",
                "context.write",
                "terminal:demo-terminal",
            }
        ),
    )
    curator = Principal("synthetic-local-curator", frozenset({"exhibition.curate"}))
    with tempfile.TemporaryDirectory(prefix="museum-exhibition-smoke-") as directory:
        engine = create_engine(
            "sqlite:///" + str(Path(directory) / "catalogue.db"), connect_args={"check_same_thread": False}
        )
        migrate(engine)
        gateway = ExhibitionGateway(SQLCatalogueStore(engine))
        gateway.execute("catalogue.publish", {"registry": registry, "expected_revision": 0}, curator)
        resolved = gateway.execute("poi.resolve", {**scope, "text": "厕所怎么走"}, actor)
        route = gateway.execute(
            "route.plan", {**scope, "terminal_id": "demo-terminal", "to_poi_id": "e3", "accessible_only": False}, actor
        )
        assert resolved["status"] == "resolved" and route["distance_m"] == 10
        arguments = {**scope, "entity_id": "demo-exhibit-01", "media_id": "demo-photo"}
        try:
            gateway.execute("media.authorize", arguments, actor)
            raise AssertionError("Demo media must not execute")
        except ToolError as exc:
            assert exc.status == 403

        class Catalog:
            def exhibit(self, entity_id):
                return {"entity_id": entity_id, **scope}

            def aliases(self, label, museum_id):
                return []

        bindings = json.loads((ROOT / "config/terminal-bindings.demo.json").read_text())
        context = ContextGateway(ContextResolver(MemoryContextStore(), Catalog(), bindings))
        snapshot = context.execute("session.open", {"terminal_id": "demo-terminal"}, actor)

        class ContextClient:
            def call(self, operation, payload):
                return context.execute(operation, payload, actor)

        context_client = ContextClient()
        content = b"original synthetic transport bytes; not museum media"
        asset_path = Path(directory) / "synthetic.bin"
        asset_path.write_bytes(content)
        licensed = copy.deepcopy(registry)
        licensed["demo"] = False  # Only this self-created transport fixture receives execution clearance.
        licensed["media"][0].update(rights="cleared", content_sha256=hashlib.sha256(content).hexdigest())
        gateway.execute("catalogue.publish", {"registry": licensed, "expected_revision": 1}, curator)
        calls = []

        def authorize_session(session_id):
            return context_client.call("context.get", {"session_id": session_id})["terminal_id"] == "demo-terminal"

        def resolve_asset(media_id):
            result = gateway.execute("media.authorize", {**arguments, "media_id": media_id}, actor)
            return {**result["items"][0], "demo": result["demo"], "path": str(asset_path)}

        app = create_device_app(
            "synthetic-loopback-token",
            authorize_session=authorize_session,
            resolve_asset=resolve_asset,
            presenter=lambda media_id, data: calls.append((media_id, data)),
        )
        listener = socket.socket()
        listener.bind(("127.0.0.1", 0))
        server = uvicorn.Server(uvicorn.Config(app, log_level="error", lifespan="off"))
        thread = threading.Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
        thread.start()
        sink = HTTPDeviceSink(f"http://127.0.0.1:{listener.getsockname()[1]}", "synthetic-loopback-token")
        try:
            deadline = time.monotonic() + 5
            while not server.started and thread.is_alive() and time.monotonic() < deadline:
                time.sleep(0.005)
            assert server.started
            tools = MuseumTools(
                json.loads((ROOT / "config/museum-tools.demo.json").read_text()),
                exhibition=gateway,
                context=context_client,
                device=sink,
            )
            payload = {**arguments, "session_id": snapshot["session_id"], "request_id": "smoke-1"}
            assert tools.call("media.show", payload, actor)["shown"] is True
            assert tools.call("media.show", payload, actor)["shown"] is True
            assert calls == [("demo-photo", content)]
            asset_path.write_bytes(b"tampered bytes")
            try:
                tools.call("media.show", {**payload, "request_id": "smoke-2"}, actor)
                raise AssertionError("Changed content must be denied")
            except ToolError:
                assert len(calls) == 1
            licensed["media"][0]["rights"] = "denied"
            gateway.execute("catalogue.publish", {"registry": licensed, "expected_revision": 2}, curator)
            try:
                tools.call("media.show", {**payload, "request_id": "smoke-3"}, actor)
                raise AssertionError("Revoked media must be denied")
            except ToolError as exc:
                assert exc.status == 403 and len(calls) == 1
            return {
                "batch": "AC-081-090",
                "mode": "synthetic-sqlite-canonical-context-loopback-http",
                "poi_resolver": "PASS",
                "shortest_route_distance_m": route["distance_m"],
                "demo_media_denied": True,
                "http_adapter": "PASS",
                "presentation_callbacks": len(calls),
                "retries_deduplicated": True,
                "hash_tamper_denied": True,
                "rights_revocation_denied": True,
                "database_revision": gateway.store.read()["revision"],
                "physical_display_acceptance": None,
                "real_route_accuracy": None,
                "presenter": "recording emulator",
                "production_redis_used": False,
            }
        finally:
            sink.close()
            server.should_exit = True
            thread.join(timeout=5)
            listener.close()
            engine.dispose()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, default=ROOT / "docs/evaluation/exhibition-http-report.json")
    args = parser.parse_args()
    report = run()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
