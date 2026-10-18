import asyncio
import base64
import json
import struct
import time

import pytest
from jsonschema import ValidationError
from museum_realtime.core import CancellationToken, EndOfTurnDetector, LatencyLogger, MockAgent, voiced_pcm
from museum_realtime.models import SpeechChunk
from museum_realtime.protocol import event, validate
from museum_realtime.runtime import RealtimeSession
from museum_realtime.server import handler
from websockets.asyncio.client import connect
from websockets.asyncio.server import serve


def run(coroutine):
    return asyncio.run(coroutine)


def test_end_of_turn_pause_resume_and_silence():
    detector = EndOfTurnDetector()
    assert detector.observe(False, 0) is None
    assert detector.observe(True, 0) == "start"
    assert detector.observe(False, 0.25) == "pause"
    assert detector.observe(True, 0.3) == "speaking"
    assert detector.observe(False, 0.7) == "pause"
    assert detector.observe(False, 1) == "end"
    assert detector.observe(False, 2) is None


def test_pcm_validation_and_detection():
    assert voiced_pcm(struct.pack("<h", 1000) * 320)
    assert not voiced_pcm(b"\x00\x00" * 320)
    with pytest.raises(ValueError):
        voiced_pcm(b"\x00")


def test_token_and_percentiles():
    token = CancellationToken()
    token.check()
    token.cancel()
    with pytest.raises(asyncio.CancelledError):
        token.check()
    logger = LatencyLogger()
    for index in range(1, 21):
        logger.record("first", 0, index / 1000)
    assert logger.report()["first"] == {"count": 20, "p50_ms": 10, "p95_ms": 19}


@pytest.mark.parametrize(
    "name,payload",
    [
        ("conversation.stop", {"raw_sql": "anything"}),
        ("speech.audio", {"turn_ref": "t"}),
        ("user.text", {"text": ""}),
    ],
)
def test_payload_rejection(name, payload):
    with pytest.raises(ValidationError):
        event(name, "s", turn_id=1, seq=1, **payload)


@pytest.mark.parametrize(
    "kwargs",
    [
        {"name": "unknown", "turn_id": 1, "seq": 1},
        {"name": "user.text", "turn_id": -1, "seq": 1},
        {"name": "user.text", "turn_id": 1, "seq": 0},
        {"name": "user.text", "turn_id": 1, "seq": 1, "source": "museum-realtime"},
    ],
)
def test_envelope_rejects_values_outside_frozen_contract(kwargs):
    fields = {"name": "user.text", "turn_id": 1, "seq": 1, "source": "agent", "text": "你好"}
    fields.update(kwargs)
    with pytest.raises(ValueError):
        event(fields.pop("name"), "s", **fields)


async def collected_session(**kwargs):
    events = []

    async def send(value):
        validate(value)
        events.append(value)

    return RealtimeSession(send, **kwargs), events


def test_interrupt_no_stale_audio_and_ack_metrics():
    async def scenario():
        session, events = await collected_session()
        await session.handle("user.text", {"text": "你好"})
        async with asyncio.timeout(2):
            while not any(e["type"] == "speech.audio" for e in events):
                await asyncio.sleep(0.001)
        turn = session.turn_ref
        await session.handle("user.voice_started", {})
        boundary = len(events)
        await asyncio.sleep(0.05)
        assert not any(e["type"] == "speech.audio" for e in events[boundary:])
        assert any(e["payload"].get("state") == "INTERRUPTED" for e in events)
        assert session.turn_ref is None
        assert session.metrics.report()["cancel_dispatch"]["p95_ms"] < 400
        await session.handle("playback.stopped", {"turn_ref": "stale"})
        assert "barge_in_ack" not in session.metrics.report()
        await session.handle("playback.stopped", {"turn_ref": turn})
        assert session.metrics.report()["barge_in_ack"]["count"] == 1
        await session.close()

    run(scenario())


def test_five_turns_and_isolation():
    async def scenario():
        session, events = await collected_session()
        other, others = await collected_session()
        for index in range(5):
            await session.handle("user.text", {"text": str(index)})
            await asyncio.wait_for(session.task, 2)
            assert session.turn.state.value == "AI_SPEAKING"
            await session.handle("playback.stopped", {"turn_ref": session.turn_ref})
            assert session.turn.state.value == "NO_SPEECH"
        assert len([e for e in events if e["type"] == "speech.finished"]) == 5
        assert session.metrics.report()["tts_first_audio"]["count"] == 5
        assert others == []
        assert other.turn_ref is None
        await session.close()
        await other.close()

    run(scenario())


class SlowAgent(MockAgent):
    async def respond(self, text, token):
        await asyncio.sleep(5)
        token.check()
        yield SpeechChunk("0", "late")


def test_cancel_while_thinking():
    async def scenario():
        session, events = await collected_session(agent=SlowAgent())
        await session.handle("user.text", {"text": "你好"})
        await asyncio.sleep(0.01)
        await session.handle("conversation.stop", {})
        assert not any(e["type"] == "speech.audio" for e in events)
        assert session.task.cancelled()
        await session.close()

    run(scenario())


def test_audio_asr_partial_final_and_aec_reference():
    class SpyAEC:
        def __init__(self):
            self.references = []

        def process(self, capture, playback_reference):
            self.references.append(playback_reference)
            return capture

    async def scenario():
        aec = SpyAEC()
        session, events = await collected_session(aec=aec)
        session.playback_reference = b"reference"
        voice = base64.b64encode(struct.pack("<h", 1000) * 320).decode()
        silence = base64.b64encode(b"\x00\x00" * 320).decode()
        await session.handle("audio.frame", {"pcm": voice})
        assert aec.references[0] == b"reference"
        await asyncio.sleep(0.01)
        assert any(e["type"] == "asr.partial" for e in events)
        assert not any(e["type"] == "asr.final" for e in events)
        session.detector.last_voice = time.monotonic() - 0.7
        await session.handle("audio.frame", {"pcm": silence})
        await asyncio.wait_for(session.task, 2)
        assert [e["type"] for e in events if e["type"].startswith("asr.")] == ["asr.partial", "asr.final"]
        assert session.audio_queue is None or session.audio_queue.empty()
        await session.close()

    run(scenario())


def test_transport_invalid_session_direction_and_recovery():
    def uplink(name, session_id, seq, **payload):
        # Uplink control frames travel on the system lane (turn_id=0); the server owns
        # turn numbering and only the downlink ever carries turn_id >= 1.
        return json.dumps(event(name, session_id, turn_id=0, seq=seq, source="client", **payload))

    async def scenario():
        async with serve(handler, "127.0.0.1", 0) as server:
            port = server.sockets[0].getsockname()[1]
            async with connect(f"ws://127.0.0.1:{port}") as socket:
                ready = json.loads(await socket.recv())
                sid = ready["session_id"]
                await socket.recv()
                await socket.recv()
                for value in (
                    "broken",
                    uplink("user.text", "wrong", 1, text="hello"),
                    uplink("avatar.state", sid, 2, state="SPEAKING"),
                ):
                    await socket.send(value)
                    assert json.loads(await socket.recv())["type"] == "system.error"
                await socket.send(uplink("user.text", sid, 3, text="你好"))
                async with asyncio.timeout(3):
                    while True:
                        received = json.loads(await socket.recv())
                        validate(received)
                        if received["type"] == "speech.audio":
                            pcm = base64.b64decode(received["payload"]["pcm"], validate=True)
                            assert len(pcm) == 640
                            break
                await socket.send(uplink("conversation.stop", sid, 4))
                cancelled = False
                async with asyncio.timeout(2):
                    while True:
                        received = json.loads(await socket.recv())
                        if received["type"] == "speech.cancelled":
                            cancelled = True
                        elif cancelled:
                            assert received["type"] != "speech.audio"
                            if received["payload"].get("state") == "LISTENING":
                                break

    run(scenario())


def test_transport_drops_duplicate_and_rejects_out_of_order():
    def uplink(name, session_id, seq, **payload):
        return json.dumps(event(name, session_id, turn_id=0, seq=seq, source="client", **payload))

    async def scenario():
        async with serve(handler, "127.0.0.1", 0) as server:
            port = server.sockets[0].getsockname()[1]
            async with connect(f"ws://127.0.0.1:{port}") as socket:
                sid = json.loads(await socket.recv())["session_id"]
                await socket.recv()
                await socket.recv()
                # playback.stopped without a matching turn is a no-op, so any downlink
                # frame here would come from the sequencing layer, not from the handler.
                await socket.send(uplink("playback.stopped", sid, 1, turn_ref="none"))
                await socket.send(uplink("playback.stopped", sid, 1, turn_ref="none"))
                with pytest.raises(TimeoutError):
                    await asyncio.wait_for(socket.recv(), 0.3)
                # seq=2 was never sent and arrives after seq=3: a gap we refuse to absorb.
                await socket.send(uplink("playback.stopped", sid, 3, turn_ref="none"))
                await socket.send(uplink("playback.stopped", sid, 2, turn_ref="none"))
                error = json.loads(await asyncio.wait_for(socket.recv(), 2))
                assert error["type"] == "system.error"
                assert error["payload"]["code"] == "invalid_event"

    run(scenario())


def test_adapter_failure_recovers():
    class BrokenAgent(MockAgent):
        async def respond(self, text, token):
            raise RuntimeError("provider failure")
            yield SpeechChunk("never", "never")

    async def scenario():
        session, events = await collected_session(agent=BrokenAgent())
        await session.handle("user.text", {"text": "hello"})
        await session.task
        assert any(e["type"] == "system.error" and e["payload"]["code"] == "pipeline_failure" for e in events)
        assert session.turn_ref is None
        assert session.turn.state.value == "NO_SPEECH"
        await session.close()

    run(scenario())


def test_audio_drop_is_not_end_of_turn():
    async def scenario():
        session, events = await collected_session()
        voice = base64.b64encode(struct.pack("<h", 1000) * 320).decode()
        await session.handle("audio.frame", {"pcm": voice})
        session.last_audio_at -= 3
        await session.tick()
        assert session.task.cancelled()
        assert session.audio_queue is None or session.audio_queue.empty()
        assert any(e["payload"].get("code") == "audio_timeout" for e in events)
        await session.close()

    run(scenario())


def test_premature_playback_ack_does_not_reset_active_turn():
    async def scenario():
        session, _ = await collected_session(agent=SlowAgent())
        await session.handle("user.text", {"text": "hello"})
        turn_id = session.turn_ref
        await session.handle("playback.stopped", {"turn_ref": turn_id})
        assert session.turn_ref == turn_id
        await session.close()

    run(scenario())


def test_speech_segments_match_frozen_plan():
    from jsonschema import Draft202012Validator
    from museum_realtime.protocol import ROOT

    async def scenario():
        session, events = await collected_session()
        await session.handle("user.text", {"text": "hello"})
        await session.task
        segments = [
            {key: value for key, value in e["payload"].items() if key != "turn_ref"}
            for e in events
            if e["type"] == "speech.segment"
        ]
        schema = json.loads((ROOT / "contracts/speech/speech-plan.schema.json").read_text())
        Draft202012Validator(schema).validate({"language": "zh-CN", "streaming": True, "segments": segments})
        await session.close()

    run(scenario())
