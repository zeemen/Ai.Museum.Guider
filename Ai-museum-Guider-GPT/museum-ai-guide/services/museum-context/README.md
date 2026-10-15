# museum-context

Canonical Context Resolver for AC-041～AC-050. Validates terminal bindings and
exhibit selections through the read-only Knowledge Gateway, stores versioned
immutable snapshots in Redis, resolves scoped references, keeps the last eight
completed turns and verifies history replay.

All inputs enter through permission-checked ToolGateway operations; consumers
cannot submit canonical snapshots, position, owner or raw Redis commands.

```bash
.venv/bin/python scripts/context_demo.py
```

Run from repository root for an isolated in-process HTTP demo using synthetic
knowledge. See [API setup, policies and acceptance](../../docs/AC-041-050.md).
Standalone production-shaped development service requires Redis and configured
terminal keys. The demo MemoryStore is never used as a silent Redis fallback.
