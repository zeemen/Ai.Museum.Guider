"""Connect to the local mock server; verify first audio, stop, and listening."""

import asyncio
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services/museum-realtime"))
from museum_realtime.protocol import event
from websockets.asyncio.client import connect


async def demo():
    async with connect("ws://127.0.0.1:8105") as socket:
        ready = json.loads(await socket.recv())
        sid = ready["session_id"]
        await socket.send(json.dumps(event("user.text", sid, text="你好")))
        start = time.monotonic()
        async with asyncio.timeout(5):
            while True:
                value = json.loads(await socket.recv())
                if value["event"] == "speech.audio":
                    print(f"Mock first audio dispatch: {(time.monotonic() - start) * 1000:.1f}ms")
                    break
        start = time.monotonic()
        await socket.send(json.dumps(event("conversation.stop", sid)))
        async with asyncio.timeout(2):
            while True:
                value = json.loads(await socket.recv())
                if value["event"] == "speech.cancelled":
                    # Headless client has no audio queue. UE must flush before this ACK.
                    await socket.send(json.dumps(event("playback.stopped", sid, turn_id=value["payload"]["turn_id"])))
                if value["payload"].get("state") == "LISTENING":
                    print(f"Mock stop to listening: {(time.monotonic() - start) * 1000:.1f}ms")
                    break


if __name__ == "__main__":
    asyncio.run(demo())
