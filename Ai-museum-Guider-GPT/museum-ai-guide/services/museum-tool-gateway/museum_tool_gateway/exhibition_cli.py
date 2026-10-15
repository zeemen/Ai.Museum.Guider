from __future__ import annotations

import argparse
import json
from pathlib import Path

from sqlalchemy import create_engine

from .exhibition import ExhibitionGateway, SQLCatalogueStore, migrate
from .gateway import Principal


def main():
    parser = argparse.ArgumentParser(description="Explicit exhibition catalogue migration/publication")
    parser.add_argument("--database-url", required=True)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("migrate")
    commands.add_parser("status")
    publish = commands.add_parser("publish")
    publish.add_argument("registry", type=Path)
    publish.add_argument("--expected-revision", required=True, type=int)
    args = parser.parse_args()
    engine = create_engine(args.database_url)
    try:
        if args.command == "migrate":
            migrate(engine)
            print(json.dumps({"schema_version": 1}))
        elif args.command == "status":
            snapshot = ExhibitionGateway(SQLCatalogueStore(engine)).execute(
                "catalogue.get", {}, Principal("local-catalogue-operator", frozenset({"exhibition.curate"}))
            )
            print(
                json.dumps(
                    {"schema_version": 1, "revision": snapshot["revision"], "demo": snapshot["registry"]["demo"]}
                )
            )
        else:
            result = ExhibitionGateway(SQLCatalogueStore(engine)).execute(
                "catalogue.publish",
                {"registry": json.loads(args.registry.read_text()), "expected_revision": args.expected_revision},
                Principal("local-catalogue-operator", frozenset({"exhibition.curate"})),
            )
            print(json.dumps(result))
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
