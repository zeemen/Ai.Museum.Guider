"""Explicit schema migration command; no service-start auto migrations."""

import argparse
import os

from .database import make_engine, migrate, rollback_empty, rollback_extension_empty


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("direction", choices=("up", "down-empty", "down-extension-empty"))
    args = parser.parse_args()
    engine = make_engine(os.environ["KNOWLEDGE_DATABASE_URL"])
    try:
        {"up": migrate, "down-empty": rollback_empty, "down-extension-empty": rollback_extension_empty}[args.direction](
            engine
        )
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
