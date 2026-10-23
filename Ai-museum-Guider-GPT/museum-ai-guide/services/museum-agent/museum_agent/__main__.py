from __future__ import annotations

import json
import os
from pathlib import Path

import uvicorn
from museum_tool_gateway.exhibition import ExhibitionGateway, SQLCatalogueStore
from museum_tool_gateway.gateway import Principal
from sqlalchemy import create_engine

from .api import TerminalRuntime, create_app
from .clients import HTTPBusinessGateway
from .contracts import ROOT
from .devices import HTTPDeviceSink
from .interaction import InteractionDirector
from .runtime import Supervisor
from .tools import MuseumTools


def canonical_enabled(value: str | None) -> bool:
    """Opt in to the frozen A contract; reject ambiguous deployment values."""
    if value not in (None, "0", "1"):
        raise ValueError("AGENT_ENABLE_CANONICAL must be 0 or 1")
    return value == "1"


def main():
    enable_canonical = canonical_enabled(os.getenv("AGENT_ENABLE_CANONICAL"))
    keys = json.loads(os.environ["AGENT_TERMINAL_KEYS"])
    context_keys = json.loads(os.environ["CONTEXT_TERMINAL_KEYS"])
    layouts = json.loads(os.getenv("AGENT_SPATIAL_BINDINGS", "{}"))
    if set(layouts) - set(keys):
        raise ValueError("Spatial bindings reference unknown terminals")
    registry = json.loads(
        Path(os.getenv("AGENT_TOOLS_REGISTRY", str(ROOT / "config/museum-tools.demo.json"))).read_text()
    )
    database_url = os.getenv("EXHIBITION_DATABASE_URL")
    engine = (
        create_engine(
            database_url, connect_args={"check_same_thread": False} if database_url.startswith("sqlite:") else {}
        )
        if database_url
        else None
    )
    exhibition = ExhibitionGateway(SQLCatalogueStore(engine)) if engine is not None else None
    if exhibition is not None:
        exhibition.store.read()
    displays = json.loads(os.getenv("AGENT_DISPLAY_BINDINGS", "{}"))
    if set(displays) - set(keys) or displays and exhibition is None:
        raise ValueError("Displays require a published exhibition database and known terminals")
    terminals = {}
    clients: list[HTTPBusinessGateway | HTTPDeviceSink] = []
    for terminal_id, api_key in keys.items():
        context = HTTPBusinessGateway(os.environ["CONTEXT_BASE_URL"], context_keys[terminal_id])
        knowledge = HTTPBusinessGateway(os.environ["KNOWLEDGE_BASE_URL"], os.environ["KNOWLEDGE_READ_API_KEY"])
        clients.extend((context, knowledge))
        device = None
        if terminal_id in displays:
            binding = displays[terminal_id]
            if set(binding) != {"base_url", "token"}:
                raise ValueError("Invalid display binding")
            device = HTTPDeviceSink(binding["base_url"], binding["token"])
            clients.append(device)
        supervisor = Supervisor(
            context, knowledge, MuseumTools(registry, device=device, exhibition=exhibition, context=context)
        )
        supervisor.orchestrator.interaction = InteractionDirector(layout=layouts.get(terminal_id))
        principal = Principal(
            "terminal:" + terminal_id,
            frozenset(
                {"agent.reply", "facility.read", "media.read", "conversation.stop", "exhibition.read"}
                | ({"device.show"} if device else set())
                | ({"context.read"} if enable_canonical else set())
            ),
        )
        terminals[terminal_id] = TerminalRuntime(api_key, principal, supervisor)
    app = create_app(terminals, enable_canonical=enable_canonical)
    try:
        uvicorn.run(app, host="127.0.0.1", port=int(os.getenv("AGENT_PORT", "8101")))
    finally:
        for client in clients:
            client.close()
        if engine is not None:
            engine.dispose()


if __name__ == "__main__":
    main()
