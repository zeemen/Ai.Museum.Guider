"""In-process HTTP demo with disposable SQLite and synthetic exhibits only."""

import io
import json
import secrets
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
for service in ("museum-knowledge", "museum-tool-gateway"):
    sys.path.insert(0, str(ROOT / "services" / service))

import base64

from docx import Document
from fastapi.testclient import TestClient
from museum_knowledge.api import create_app
from museum_knowledge.database import make_engine, migrate


def main():
    engine = make_engine("sqlite://")
    migrate(engine)
    key = secrets.token_urlsafe(32)
    bundle = json.loads((ROOT / "tests/fixtures/knowledge/demo-bundle.json").read_text())
    try:
        with TestClient(create_app(engine, key)) as client:

            def call(operation, payload):
                response = client.post(
                    f"/v1/tools/{operation}", json=payload, headers={"Authorization": f"Bearer {key}"}
                )
                response.raise_for_status()
                return response.json()["data"]

            imported = call("bundle.import", {"bundle": bundle})
            exhibits = call("exhibit.list", {"limit": 50})
            resolved = call("alias.resolve", {"label": "样品01"})
            pack = call("pack.current", {"entity_id": resolved["entity_ids"][0]})
            document = Document()
            document.add_paragraph("虚构演示资料；不能作为真实馆藏证据。")
            stream = io.BytesIO()
            document.save(stream)
            ingested = call(
                "document.ingest",
                {
                    "source_id": "demo-source",
                    "filename": "demo.docx",
                    "content_base64": base64.b64encode(stream.getvalue()).decode(),
                },
            )
            print(
                json.dumps(
                    {
                        "demo": True,
                        "import": imported,
                        "exhibits": len(exhibits),
                        "resolved": resolved,
                        "identity_short": pack["pack"]["identity_short"],
                        "evidence_status": pack["evidence_status"],
                        "docx": ingested,
                        "hotwords": len(call("hotwords.generate", {})),
                    },
                    ensure_ascii=False,
                    indent=2,
                )
            )
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
