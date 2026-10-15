"""Explicit canonical-session to realtime-session binding; called from a worker thread."""

from __future__ import annotations

import asyncio
from typing import Protocol

from museum_tool_gateway.gateway import ToolError


class Interruptible(Protocol):
    async def interrupt(self) -> None: ...


class RealtimeControlSink:
    def __init__(self, bindings: dict[str, tuple[asyncio.AbstractEventLoop, Interruptible]]):
        self.bindings = dict(bindings)

    def stop(self, session_id: str) -> None:
        binding = self.bindings.get(session_id)
        if binding is None:
            raise ToolError("control_session_not_bound", 403)
        loop, session = binding
        try:
            if asyncio.get_running_loop() is loop:
                raise ToolError("control_requires_worker_thread", 503)
        except RuntimeError:
            pass
        if not loop.is_running():
            raise ToolError("control_loop_unavailable", 503)
        future = asyncio.run_coroutine_threadsafe(session.interrupt(), loop)
        try:
            future.result(timeout=0.4)
        except Exception as exc:
            future.cancel()
            raise ToolError("control_interrupt_failed", 503) from exc
