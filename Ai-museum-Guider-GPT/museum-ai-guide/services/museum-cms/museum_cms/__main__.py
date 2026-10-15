from __future__ import annotations

import json
import os
from pathlib import Path

import uvicorn

from .api import create_app
from .client import KnowledgeClient
from .service import ConsoleGateway, DeviceRegistry, Operator, QuestionJournal


def main():
    reader = KnowledgeClient(os.environ["KNOWLEDGE_BASE_URL"], os.environ["KNOWLEDGE_READ_API_KEY"])
    writer = KnowledgeClient(os.environ["KNOWLEDGE_BASE_URL"], os.environ["KNOWLEDGE_WRITE_API_KEY"])
    try:
        operators = {name: Operator(**value) for name, value in json.loads(os.environ["CMS_OPERATORS"]).items()}
        release = json.loads(Path(os.environ["CMS_RELEASE_FILE"]).read_text())
        console = ConsoleGateway(
            reader,
            writer,
            questions=QuestionJournal(),
            devices=DeviceRegistry(json.loads(os.getenv("CMS_DEVICE_IDS", "[]"))),
            release=release,
        )
        uvicorn.run(create_app(console, operators), host="127.0.0.1", port=int(os.getenv("CMS_PORT", "8105")))
    finally:
        reader.close()
        writer.close()


if __name__ == "__main__":
    main()
