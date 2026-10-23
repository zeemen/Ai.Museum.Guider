# Browser push-to-talk guide

The browser host supports click-to-record questions when local assembly has an ASR provider. This is end-of-recording transcription, not automatic VAD, wake-word recognition or streaming transcription. A normal turn is microphone capture → configured ASR → Agent → reviewed video and configured TTS → completion.

New speech configurations default to Tencent Cloud; existing saved choices and alternative suppliers are preserved. See [Tencent configuration](tencent-speech.md). Configure ASR and TTS with `npm run tts:settings`, then launch a new guide session:

```sh
npm run local -- --manifest /absolute/path/catalogue.json --media-root /absolute/path/media \
  --agent-origin http://127.0.0.1:8000 --session-id RESOLVER_SESSION_ID \
  --asr-config "$HOME/.config/museum-guide/asr.json" \
  --tts-config "$HOME/.config/museum-guide/tts.json"
```

The Agent service must be running and the session must already exist in Resolver. Agent authorization remains in `MUSEUM_AGENT_API_KEY`. Use `--mock-agent` instead of `--agent-origin/--session-id` only for explicitly synthetic demonstrations. A usable reviewed catalogue is required; the production catalogue is still empty. Do not treat fixture approvals as production approvals.

Open the printed local capability URL, click “启用声音”, then “开始说话”. Stop with “结束并提问” or wait for the 15-second capture limit. The page displays the recognized question immediately after ASR final, segment captions after confirmed audio output, and the complete answer after completion. See [visitor feedback](visitor-feedback.md). “取消本轮” cancels capture, ASR, Agent or playback as applicable. A new recording can interrupt an existing coordinator answer after confirmed output stop. The text terminal keeps `/status`, `/interrupt`, `/recover` and `/quit`; text questions are disabled when audio ASR is selected.

## Transport and lifecycle

The existing single-renderer bearer capability, origin checks and client identity protect all voice routes. `/host/voice/start` is a local administrative ticket request. It first checks browser audio readiness when required, stops an existing answer, and recovers previous faults. It returns a canonical `microphone.capture` envelope with coordinator-issued trace/session identity, request id, generation and reserved reply sequence. Only one outstanding ticket is allowed, expiring after 30 seconds.

The browser returns `microphone.recorded` to `/host/voice`. The backend consumes the ticket once, validates correlation and canonical source/sequence, and accepts no provider URL, credentials or knowledge context from the renderer. The upload is bounded to 650000 JSON bytes, decoding to at most 480000 bytes of even-length canonical-base64 16kHz mono PCM. Oversized, malformed, stale or replayed inputs cannot invoke ASR. An incomplete upload times out after 20 seconds. Recording cancellation consumes the same ticket without calling a model.

The coordinator wraps the PCM as an async frame source. `StreamingAsrAdapter` and the injected provider apply their own deadlines, output validation and cancellation. Results return as a canonical `microphone.result` envelope, correlated to the consumed ticket and rendered with textContent. The seven canonical schema files remain unchanged; these payloads extend only the internal host schema.

Closing the page aborts capture and active upload/answer. Late microphone authorization is cleaned up and does not leave tracks live. Coordinator close cancels active ASR, clears tickets/timers, stops outputs and closes the HTTP server. `cancelTurn()` now covers USER_SPEAKING as well as thinking/speaking, and restores listening after confirmed output reset. Failure results are sanitized; starting the next turn invokes recovery rather than replaying the failed question.

## Verification

196 Node tests pass, including ticket authentication, single-use enforcement, forged sequence rejection, ASR failure/recovery and cancellation before Agent invocation. Cross-service Node→Python Agent/avatar integration passes separately. Chrome 155 verification uses a synthetic fake microphone, injected ASR/TTS providers and synthetic reviewed video; it confirms actual AudioWorklet capture, video decoding, WebAudio playback, ASR cancellation, successful subsequent turns, late-permission cleanup and mobile layout with no console errors. These checks do not establish real cloud credentials, recognition accuracy, production asset approval or physical-device acceptance.

## Timing scope correction (2026-10-21)

See [latency scopes](latency-measurement.md): server timing now starts before ASR; correlated browser recording-stop to output-clock elapsed time includes upload and recognition. Neither equals acoustic end-of-speech or physical audiovisual acceptance.
