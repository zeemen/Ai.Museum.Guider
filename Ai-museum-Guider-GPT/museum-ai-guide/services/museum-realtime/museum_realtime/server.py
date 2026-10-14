"""Local development transport; one isolated runtime per WebSocket."""

from __future__ import annotations

import asyncio
import json
import os

from jsonschema import ValidationError
from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed

from .protocol import validate
from .runtime import RealtimeSession

CLIENT_EVENTS = {"user.text", "audio.frame", "user.voice_started", "conversation.stop", "playback.stopped"}


async def handler(socket) -> None:
    async def send(value: dict) -> None:
        await socket.send(json.dumps(value, ensure_ascii=False))

    session = RealtimeSession(send)
    try:
        await session.ready()
        while True:
            try:
                message = await asyncio.wait_for(socket.recv(), timeout=0.1)
            except TimeoutError:
                await session.tick()
                continue
            try:
                value = json.loads(message)
                validate(value)
                if value.get("session_id") != session.session_id or value["event"] not in CLIENT_EVENTS:
                    raise ValueError("Invalid session or event direction")
                await session.handle(value["event"], value["payload"])
            except (ValueError, TypeError, KeyError, ValidationError):
                await session.emit("error", code="invalid_event")
    except ConnectionClosed:
        pass
    finally:
        await session.close()
        print(json.dumps({"session_id": session.session_id, "metrics": session.metrics.report()}))


async def main() -> None:
    async with serve(
        handler,
        "127.0.0.1",
        int(os.getenv("REALTIME_PORT", "8105")),
        max_size=16384,
        max_queue=8,
        write_limit=16384,
        ping_interval=20,
        ping_timeout=20,
    ):
        await asyncio.get_running_loop().create_future()


if __name__ == "__main__":
    asyncio.run(main())
