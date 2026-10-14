# museum-realtime

Conversation runtime with isolated WebSocket sessions, streaming ASR input/output,
streamed PCM TTS, seven turn states, five avatar states, stop/cancellation,
playback reference/AEC interface, and latency summaries.

Run from the repository root:

```bash
uv venv .venv
uv pip install --python .venv/bin/python -r pyproject.toml
PYTHONPATH=services/museum-realtime .venv/bin/python -m museum_realtime.server
```

Then `.venv/bin/python scripts/realtime_demo.py` in another terminal.
The development server listens on 127.0.0.1:8105 only. Transport is implemented with
[websockets asyncio](https://websockets.readthedocs.io/en/stable/reference/asyncio/server.html).

Default adapters are mocks: ASR returns “你好”; TTS emits a PCM tone fixture.
ASRGateway/TTSGateway and EchoCanceller are injection seams for real providers.
The pause detector is heuristic; PassthroughAEC does not remove echo.

See [AC-007～020 acceptance record](../../docs/AC-007-020.md) for contracts,
metrics, regression commands, and remaining hardware validation.
