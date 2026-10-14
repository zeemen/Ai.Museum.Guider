"""Realtime primitives; monotonic clocks and PCM16 throughout."""

from __future__ import annotations

import asyncio
import math
import struct
import time
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Protocol

from .models import SpeechChunk


class CancellationToken:
    def __init__(self) -> None:
        self.cancelled = False

    def cancel(self) -> None:
        self.cancelled = True

    def check(self) -> None:
        if self.cancelled:
            raise asyncio.CancelledError


class AvatarState(StrEnum):
    IDLE = "IDLE"
    LISTENING = "LISTENING"
    THINKING = "THINKING"
    SPEAKING = "SPEAKING"
    INTERRUPTED = "INTERRUPTED"


@dataclass
class EndOfTurnDetector:
    pause_ms: int = 200
    end_ms: int = 650
    last_voice: float | None = None
    active: bool = False

    def observe(self, voiced: bool, now: float) -> str | None:
        if voiced:
            self.last_voice = now
            if not self.active:
                self.active = True
                return "start"
            return "speaking"
        if not self.active or self.last_voice is None:
            return None
        silence = (now - self.last_voice) * 1000
        if silence >= self.end_ms:
            self.active = False
            return "end"
        if silence >= self.pause_ms:
            return "pause"
        return None


class EchoCanceller(Protocol):
    def process(self, capture: bytes, playback_reference: bytes) -> bytes: ...


class PassthroughAEC:
    """Integration seam only; does not remove echo. Use headphones in the demo."""

    def process(self, capture: bytes, playback_reference: bytes) -> bytes:
        return capture


def voiced_pcm(pcm: bytes, threshold: float = 500) -> bool:
    if not pcm or len(pcm) % 2:
        raise ValueError("Expected nonempty little-endian PCM16")
    samples = struct.unpack(f"<{len(pcm) // 2}h", pcm)
    return math.sqrt(sum(s * s for s in samples) / len(samples)) >= threshold


@dataclass
class LatencyLogger:
    samples: dict[str, list[float]] = field(default_factory=dict)

    def record(self, metric: str, start: float, end: float | None = None) -> None:
        self.samples.setdefault(metric, []).append(((time.monotonic() if end is None else end) - start) * 1000)

    def report(self) -> dict:
        result = {}
        for name, values in self.samples.items():
            ordered = sorted(values)
            result[name] = {
                "count": len(values),
                "p50_ms": ordered[math.ceil(len(values) * 0.5) - 1],
                "p95_ms": ordered[math.ceil(len(values) * 0.95) - 1],
            }
        return result


class MockAgent:
    async def respond(self, text: str, token: CancellationToken) -> AsyncIterator[SpeechChunk]:
        for index, sentence in enumerate(("您好，我是博物馆数字馆员。", "您可以随时打断我，继续提问。")):
            token.check()
            yield SpeechChunk(str(index), sentence, is_final=index == 1)
            await asyncio.sleep(0)
