"""Knowledge HTTP routes → Context Resolver demo; isolated memory stores and synthetic exhibits."""

import json
import secrets
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
for service in ("museum-context", "museum-knowledge", "museum-tool-gateway"):
    sys.path.insert(0, str(ROOT / "services" / service))

import httpx
from fastapi.testclient import TestClient
from museum_context.api import create_app as context_app
from museum_context.catalog import HTTPKnowledgeCatalog
from museum_context.gateway import ContextGateway
from museum_context.resolver import ContextResolver
from museum_context.store import MemoryContextStore
from museum_knowledge.api import create_app as knowledge_app
from museum_knowledge.database import make_engine, migrate


def main():
    engine = make_engine("sqlite://")
    migrate(engine)
    write_key, read_key, terminal_key = (secrets.token_urlsafe(32) for _ in range(3))
    try:
        with TestClient(knowledge_app(engine, write_key, read_key)) as knowledge:
            bundle = json.loads((ROOT / "tests/fixtures/knowledge/demo-bundle.json").read_text())
            imported = knowledge.post(
                "/v1/tools/bundle.import", json={"bundle": bundle}, headers={"Authorization": f"Bearer {write_key}"}
            )
            imported.raise_for_status()

            def transport(request):
                response = knowledge.post(request.url.path, content=request.content, headers=dict(request.headers))
                return httpx.Response(response.status_code, json=response.json())

            catalog = HTTPKnowledgeCatalog("http://knowledge.test", read_key, transport=httpx.MockTransport(transport))
            registry = json.loads((ROOT / "config/terminal-bindings.demo.json").read_text())
            gateway = ContextGateway(ContextResolver(MemoryContextStore(), catalog, registry))
            with TestClient(context_app(gateway, {"demo-terminal": terminal_key})) as context:

                def call(operation, payload):
                    response = context.post(
                        f"/v1/tools/{operation}", json=payload, headers={"Authorization": f"Bearer {terminal_key}"}
                    )
                    response.raise_for_status()
                    return response.json()["data"]

                initial = call("session.open", {"terminal_id": "demo-terminal"})
                selected = call(
                    "exhibit.select",
                    {"session_id": initial["session_id"], "entity_id": "demo-exhibit-01", "expected_revision": 1},
                )
                reference = call("reference.resolve", {"session_id": initial["session_id"], "text": "它为什么这么长？"})
                second = call(
                    "exhibit.select",
                    {
                        "session_id": initial["session_id"],
                        "entity_id": "demo-exhibit-02",
                        "expected_revision": selected["revision"],
                    },
                )
                comparison = call(
                    "reference.resolve", {"session_id": initial["session_id"], "text": "它和刚才那个有什么区别？"}
                )
                turn = call(
                    "conversation.append",
                    {
                        "session_id": initial["session_id"],
                        "turn_id": "demo-turn",
                        "context_snapshot_id": selected["snapshot_id"],
                        "user_text": "它为什么这么长？",
                        "assistant_text": "虚构演示资料不足以给出真实解释。",
                        "expected_revision": second["revision"],
                    },
                )
                replay = call("context.replay", {"session_id": initial["session_id"]})
                print(
                    json.dumps(
                        {
                            "demo": True,
                            "transport": "in-process HTTP",
                            "space": turn["space"],
                            "followup_entity_ids": reference["entity_ids"],
                            "comparison_entity_ids": comparison["entity_ids"],
                            "current_entity_id": turn["exhibit"]["entity_id"],
                            "turn_input_entity_id": turn["conversation"]["turns"][0]["entity_id"],
                            "replay": replay,
                        },
                        ensure_ascii=False,
                        indent=2,
                    )
                )
            catalog.close()
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
