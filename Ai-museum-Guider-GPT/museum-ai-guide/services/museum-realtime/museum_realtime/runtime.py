from __future__ import annotations

import asyncio
import base64
import contextlib
import time
from collections.abc import AsyncIterator, Awaitable, Callable
from uuid import uuid4

from .core import (
    AvatarState,
    CancellationToken,
    EchoCanceller,
    EndOfTurnDetector,
    LatencyLogger,
    MockAgent,
    PassthroughAEC,
    voiced_pcm,
)
from .interfaces import ASRGateway, TTSGateway
from .mocks import MockASRGateway, MockTTSGateway
from .models import SpeechChunk, TurnState
from .protocol import event
from .sequencing import TurnSequencer
from .turn import TurnTakingEngine

# Envelope `source` is a closed enum in the frozen contract. Each event family has
# exactly one owner, so the mapping is explicit rather than a single catch-all.
SOURCE_BY_EVENT = {
    "asr.partial": "asr",
    "asr.final": "asr",
    "speech.segment": "agent",
    "speech.audio": "tts",
    "speech.finished": "tts",
    "speech.cancelled": "tts",
    "avatar.state": "avatar",
    "turn.state": "agent",
    "session.ready": "system",
    "session.metrics": "system",
    "system.error": "system",
}


class RealtimeSession:
    def __init__(
        self,
        send: Callable[[dict], Awaitable[None]],
        *,
        asr: ASRGateway | None = None,
        tts: TTSGateway | None = None,
        agent: MockAgent | None = None,
        aec: EchoCanceller | None = None,
    ) -> None:
        self.session_id = str(uuid4())
        self.session_trace = f"TRC-{uuid4().hex[:12]}"
        self.sequencer = TurnSequencer()
        self.send = send
        self.asr = asr or MockASRGateway("你好")
        self.tts = tts or MockTTSGateway()
        self.agent = agent or MockAgent()
        self.aec = aec or PassthroughAEC()
        self.turn = TurnTakingEngine()
        self.detector = EndOfTurnDetector()
        self.metrics = LatencyLogger()
        self.task: asyncio.Task | None = None
        self.token = CancellationToken()
        self.turn_ref: str | None = None
        self.pending_playback: str | None = None
        self.interrupt_at: float | None = None
        self.playback_reference = b""
        self.audio_queue: asyncio.Queue[bytes | None] | None = None
        self.frame_bytes = 0
        self.last_audio_at = 0.0
        self.utterance_at = 0.0
        self.closed = False
        self.playback_finished = False

    async def emit(self, name: str, **payload: object) -> None:
        turn_id, seq = self.sequencer.next_seq(self.session_id)
        await self.send(
            event(
                name,
                self.session_id,
                turn_id=turn_id,
                seq=seq,
                trace_id=self.turn_ref or self.session_trace,
                source=SOURCE_BY_EVENT.get(name, "agent"),
                **payload,
            )
        )

    async def state(self, avatar: AvatarState) -> None:
        await self.emit("avatar.state", state=avatar.value)
        await self.emit("turn.state", state=self.turn.state.value)

    async def ready(self) -> None:
        await self.emit("session.ready", mode="mock")
        await self.state(AvatarState.IDLE)

    async def interrupt(self) -> None:
        old = self.turn_ref
        self.interrupt_at = time.monotonic() if old else None
        self.token.cancel()
        if self.task and not self.task.done():
            self.task.cancel()
        await self.tts.stop()
        if self.task:
            with contextlib.suppress(asyncio.CancelledError):
                await self.task
        if old:
            self.pending_playback = old
            self.turn.state = TurnState.USER_BARGE_IN
            await self.state(AvatarState.INTERRUPTED)
            await self.emit("speech.cancelled", turn_ref=old)
            self.metrics.record("cancel_dispatch", self.interrupt_at or time.monotonic())
        self.sequencer.close_turn(self.session_id)
        self.turn_ref = None
        self.audio_queue = None
        self.frame_bytes = 0
        self.detector.active = False
        self.playback_reference = b""
        self.turn.reset()
        await self.state(AvatarState.LISTENING)

    async def handle(self, name: str, payload: dict) -> None:
        if name in ("conversation.stop", "user.voice_started"):
            await self.interrupt()
            if name == "user.voice_started":
                self.turn.user_voice_started()
                await self.state(AvatarState.LISTENING)
        elif name == "playback.stopped":
            if payload["turn_ref"] == self.pending_playback:
                if self.interrupt_at is not None:
                    self.metrics.record("barge_in_ack", self.interrupt_at)
                self.pending_playback = None
                self.interrupt_at = None
            elif payload["turn_ref"] == self.turn_ref and self.playback_finished:
                self.sequencer.close_turn(self.session_id)
                self.turn_ref = None
                self.playback_reference = b""
                self.turn.reset()
                await self.state(AvatarState.LISTENING)
        elif name == "user.text":
            await self.interrupt()
            await self.start_response(payload["text"], time.monotonic())
        elif name == "audio.frame":
            pcm = base64.b64decode(payload["pcm"], validate=True)
            if not pcm or len(pcm) % 2 or len(pcm) > 6400:
                raise ValueError("PCM frame must contain 1–200ms mono PCM16 at 16kHz")
            pcm = self.aec.process(pcm, self.playback_reference)
            now = time.monotonic()
            self.last_audio_at = now
            observed = self.detector.observe(voiced_pcm(pcm), now)
            if observed == "start":
                await self.interrupt()
                self.detector.active = True
                self.detector.last_voice = now
                self.utterance_at = now
                self.turn_ref = str(uuid4())
                self.sequencer.open_turn(self.session_id, self.turn_ref)
                self.token = CancellationToken()
                self.playback_finished = False
                self.audio_queue = asyncio.Queue(maxsize=100)
                self.task = asyncio.create_task(self.recognize(self.audio_queue, self.turn_ref, self.token))
                self.turn.user_voice_started()
                await self.state(AvatarState.LISTENING)
            if self.detector.active or observed == "end":
                self.frame_bytes += len(pcm)
                if self.frame_bytes > 16000 * 2 * 30:
                    await self.interrupt()
                    raise ValueError("Utterance exceeds 30 seconds")
                if self.audio_queue is not None:
                    try:
                        self.audio_queue.put_nowait(pcm)
                    except asyncio.QueueFull:
                        await self.interrupt()
                        raise ValueError("ASR audio queue overflow") from None
            if observed == "speaking":
                self.turn.user_speaking()
                await self.emit("turn.state", state=self.turn.state.value)
            elif observed == "pause":
                self.turn.user_paused()
                await self.emit("turn.state", state=self.turn.state.value)
            elif observed == "end":
                await self.finish_audio()

    async def tick(self) -> None:
        # Missing microphone frames must not be interpreted as silence.
        if self.detector.active and time.monotonic() - self.last_audio_at > 2:
            await self.interrupt()
            await self.emit("system.error", code="audio_timeout")

    async def finish_audio(self) -> None:
        self.frame_bytes = 0
        self.utterance_at = time.monotonic()
        self.turn.user_finished()
        await self.state(AvatarState.THINKING)
        if self.audio_queue is not None:
            try:
                self.audio_queue.put_nowait(None)
            except asyncio.QueueFull:
                await self.interrupt()
                raise ValueError("ASR audio queue overflow") from None

    async def recognize(self, queue: asyncio.Queue[bytes | None], turn_ref: str, token: CancellationToken) -> None:
        async def source() -> AsyncIterator[bytes]:
            while True:
                frame = await queue.get()
                token.check()
                if frame is None:
                    return
                yield frame

        try:
            async for result in self.asr.transcribe(source()):
                token.check()
                await self.emit("asr.final" if result.is_final else "asr.partial", turn_ref=turn_ref, text=result.text)
                if result.is_final:
                    await self.respond(result.text, self.utterance_at, turn_ref, token)
                    return
            await self.emit("system.error", code="asr_no_final")
            self.sequencer.close_turn(self.session_id)
            self.turn_ref = None
            self.turn.reset()
            await self.state(AvatarState.LISTENING)
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 -- adapter failures must restore a safe listening state
            await self.failure()

    async def start_response(self, text: str, started: float) -> None:
        self.turn_ref = str(uuid4())
        self.sequencer.open_turn(self.session_id, self.turn_ref)
        self.token = CancellationToken()
        self.playback_finished = False
        await self.emit("asr.final", turn_ref=self.turn_ref, text=text)
        self.task = asyncio.create_task(self.respond(text, started, self.turn_ref, self.token))

    async def failure(self) -> None:
        self.token.cancel()
        self.audio_queue = None
        self.detector.active = False
        await self.tts.stop()
        if self.turn_ref:
            await self.emit("speech.cancelled", turn_ref=self.turn_ref)
        self.sequencer.close_turn(self.session_id)
        self.turn_ref = None
        self.turn.reset()
        await self.emit("system.error", code="pipeline_failure")
        await self.state(AvatarState.LISTENING)

    async def respond(self, text: str, started: float, turn_ref: str, token: CancellationToken) -> None:
        try:
            self.turn.user_finished()
            await self.state(AvatarState.THINKING)
            first = True
            async for chunk in self.agent.respond(text, token):
                token.check()
                await self.emit(
                    "speech.segment",
                    turn_ref=turn_ref,
                    segment_id=chunk.segment_id,
                    text=chunk.text,
                    priority="answer" if first else "explanation",
                    pause_after_ms=0,
                )

                async def chunks(segment: SpeechChunk = chunk) -> AsyncIterator[SpeechChunk]:
                    yield segment

                async for pcm in self.tts.synthesize(chunks()):
                    token.check()
                    if first:
                        self.metrics.record("tts_first_audio", started)
                        self.turn.ai_started()
                        await self.state(AvatarState.SPEAKING)
                        first = False
                    self.playback_reference = pcm
                    await self.emit(
                        "speech.audio",
                        turn_ref=turn_ref,
                        segment_id=chunk.segment_id,
                        pcm=base64.b64encode(pcm).decode(),
                        sample_rate=16000,
                        encoding="pcm_s16le",
                    )
            token.check()
            self.playback_finished = True
            await self.emit("speech.finished", turn_ref=turn_ref)
            # Stay SPEAKING until client confirms its playback queue is drained.
        except asyncio.CancelledError:
            raise
        except Exception:  # noqa: BLE001 -- adapter failures must restore a safe listening state
            await self.failure()

    async def close(self) -> None:
        self.closed = True
        self.token.cancel()
        if self.task:
            self.task.cancel()
            with contextlib.suppress(asyncio.CancelledError, Exception):
                await self.task
        await self.tts.stop()
        self.audio_queue = None
