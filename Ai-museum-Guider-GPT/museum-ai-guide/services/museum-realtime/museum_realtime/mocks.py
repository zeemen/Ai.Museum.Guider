from __future__ import annotations

import asyncio
import math
import struct
from collections.abc import AsyncIterator

from .interfaces import ASRGateway, TTSGateway
from .models import ASRPartial, SpeechChunk


class MockASRGateway(ASRGateway):
    def __init__(self, transcript: str = "你好") -> None:
        self.transcript = transcript

    async def transcribe(self, frames: AsyncIterator[bytes]) -> AsyncIterator[ASRPartial]:
        seen = False
        async for _ in frames:
            if not seen:
                seen = True
                midpoint = max(1, len(self.transcript) // 2)
                yield ASRPartial(self.transcript[:midpoint], confidence=0.99, is_final=False)
        if seen:
            yield ASRPartial(self.transcript, confidence=0.99, is_final=True)


class MockTTSGateway(TTSGateway):
    def __init__(self) -> None:
        self.stopped = False

    async def synthesize(self, chunks: AsyncIterator[SpeechChunk]) -> AsyncIterator[bytes]:
        self.stopped = False
        async for chunk in chunks:
            if self.stopped:
                return
            # Audible PCM tone fixture, not synthesized Chinese speech.
            for frame in range(10):
                if self.stopped:
                    return
                yield b"".join(
                    struct.pack("<h", int(2000 * math.sin(2 * math.pi * 440 * (frame * 320 + i) / 16000)))
                    for i in range(320)
                )
                await asyncio.sleep(0.02)

    async def stop(self) -> None:
        self.stopped = True
