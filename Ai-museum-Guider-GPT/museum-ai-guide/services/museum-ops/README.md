# Museum operator tools V0.1

Use `PYTHONPATH=services/museum-ops .venv/bin/python -m museum_ops --help` from the project root.
These are explicit trusted-host commands, never visitor tools or arbitrary device proxies.

[Release/install/backup/watch/soak instructions and limits](../../docs/AC-111-120.md)
include the distinction between a source pointer switch and an actual running-container rollback.

Run `.venv/bin/python scripts/release_local_smoke.py` for an isolated local exercise.
Production deployment, image build, PostgreSQL restore and the real 72-hour soak remain unverified.
