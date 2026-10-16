"""Local integration fixture only; uses synthetic knowledge and an in-memory Resolver."""

import json
import os
import socket
import sys
from pathlib import Path

import uvicorn

B_ROOT = Path(__file__).resolve().parents[3] / "Ai-museum-Guider-GPT/museum-ai-guide"
for service in ("museum-agent", "museum-tool-gateway", "museum-context"):
    sys.path.insert(0, str(B_ROOT / "services" / service))
sys.path.insert(0, str(B_ROOT / "services/museum-agent/tests"))
from museum_agent.api import TerminalRuntime, create_app
from museum_agent.runtime import Supervisor
from museum_agent.tools import MuseumTools
from test_agent import OWNER, ContextClient, Knowledge, Sink

context, knowledge, sink = ContextClient(), Knowledge(), Sink()
knowledge.state = os.environ["MUSEUM_TEST_EVIDENCE_STATE"]
assert knowledge.state in {"CONFIRMED", "UNKNOWN"}
registry = json.loads((B_ROOT / "config/museum-tools.demo.json").read_text())
supervisor = Supervisor(
    context, knowledge, MuseumTools(registry, control=sink, device=sink)
)
app = create_app(
    {"t1": TerminalRuntime(os.environ["MUSEUM_TEST_AGENT_KEY"], OWNER, supervisor)},
    enable_canonical=True,
)
listener = socket.socket()
listener.bind(("127.0.0.1", 0))
print(
    json.dumps(
        {
            "url": f"http://127.0.0.1:{listener.getsockname()[1]}",
            "session_id": context.snapshot["session_id"],
        }
    ),
    flush=True,
)
try:
    uvicorn.Server(uvicorn.Config(app, log_level="error", lifespan="off")).run(
        sockets=[listener]
    )
finally:
    listener.close()
