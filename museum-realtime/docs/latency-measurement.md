# Latency measurement scopes · 2026-10-21

This change restores the local regression baseline and corrects timing scope before product experience work. It does not certify a product Gate, acoustic AEC, natural interruption, physical output or lipsync.

## Two clocks, two distinct measurements

The coordinator records T0 **before calling ASR**, and ASR_FINAL when the final transcript returns. `coordinator_asr_ms` therefore includes provider/input wait. `coordinator_input_to_output_ack_ms` measures coordinator input → first playback ACK; its start is after a completed browser upload is validated, so it is not visitor end-of-speech latency. The old `ttfma_ms` and aggregate `ttfma` remain diagnostic aliases for compatibility.

For browser voice turns, MicrophoneCapture notifies its caller when graceful stop is initiated, **before track stop and worklet flush**. The voice client records `performance.now()` then, and uses the same monotonic clock after WebAudio confirms the first chunk has reached its output clock. `browser_recording_stop_to_output_clock_ms` includes capture flush, encoding/upload, ASR, Agent, video startup, synthesis, delivery and browser output scheduling. Manual stop and automatic recording-limit stop are supported. Cancelled or permission-failed recordings do not create speech-end measurements.

The local ticket optionally carries `input_turn_id` reserved by the trusted assembly. First-output timing is attached only when the active recording's turn matches the audio event, its phase is processing, it is not cancelled, and the chunk index is zero. The value is a nonnegative integer capped at 120000ms. It travels on the existing canonical `audio.played` reply, with existing request/generation/sequence correlation, through the sink's first write into the runtime report. No wall-clock timestamps are exchanged between browsers and server. Old hosts/ACKs without this optional measurement remain valid; absence stays null, never zero.

This browser measurement starts at recording stop, **not acoustic VAD end**. A user may stop late. Browser output-clock confirmation is a software proxy, not proof of physical speaker sound, meaningful speech onset, video-lip phase or naturalness. Test HTTP delays and synthetic media must remain labelled as such.

## Product and legacy mark mapping

| Local legacy mark | Actual meaning after this change | Product V3.2 equivalence |
|---|---|---|
| T0 | Coordinator accepted input before ASR | Not product T0 (terminal VAD stop) |
| ASR_FINAL / T1 | Transcript final / local EOT accepted | Related to product T1; detector latency is unmeasured |
| T2 | Context ready | Not product T2 (LLM first sentence) |
| T3 | Agent request | Not product T3 (TTS network first packet) |
| T4 | Agent response ready | Not product T4 (lipsync-video first frame) |
| T5 / T7 | First playback chunk ACK | Browser output proxy when a real browser sink is used; Mock timing otherwise |
| T6 | Avatar start ACK | Reviewed video first frame at most; no lipsync generation evidence |

Reports have schema `museum-local-latency/0.2`, explicit `measurement_scope`, `mark_semantics`, `gate_scope: local_diagnostic_only`, and `product_gate_eligible: false`. Legacy `turn_detection_ms` is null because no acoustic detector is measured; `asr_final_to_eot_accept_ms` identifies the local state acceptance separately. Legacy synthesis/Avatar phase names remain coordinator diagnostic differences, not pure provider/network or physical measurements. Never compare local T4 directly with product T4 or use these diagnostic gate booleans as RC1 acceptance.

Aborted turns stay in raw reports but are excluded from successful first-output aggregates. Confirmed interruption durations are retained in barge-in statistics even though cancellation aborts that turn. A browser duration is recorded only once per turn; raw text, audio, provider credentials and user identity are not part of these metrics.

## CLI shutdown ordering

Previously a cancelled utterance could print “本轮已取消” while `/interrupt` was still waiting for output-stop ACK. An immediate `/quit` then closed the session before that accepted control completed, causing the CLI regression failure. The CLI now tracks accepted interrupt/recover operations. Shutdown rejects new input and waits for those controls before closing adapters; ordinary long-running utterances are still cancelled by session close. This preserves the stop/reset acknowledgement requirement rather than merely loosening the test.

## Validation

- Existing failing CLI case and a new immediate interrupt+quit case passed 20 repeated runs (40 case executions).
- Deterministic ASR delay is included in coordinator timing; cancelled turns cannot improve successful first-output percentiles; interruption timing remains counted.
- Tests cover recording stop before cleanup, no cancellation measurement, first-write metadata, canonical host reply transport and compatibility with old ACKs.
- Chrome 155 exercised actual capture, video decode and WebAudio using synthetic media and native Tencent adapters with fake HTTP. With an injected 350ms ASR delay, one sample reported 357ms coordinator ASR, 461ms coordinator ingress→ACK and 477ms recording-stop→output-clock. This is a diagnostic example, not a P50/P95 or cloud measurement. Cancellation, next-turn success, late permission cleanup and mobile layout also passed with no console errors.
- Real cloud entitlements, acoustic stop, meaningful-first-speech, physical speaker/camera synchronization and product G1/G2/G7 remain pending.

本批最终验证（2026-10-21）：A区218项测试全部通过，0失败、0跳过；Node→Python Agent/Avatar合成回环集成通过。Chrome为合成输入/模拟供应商HTTP验证，未调用真实腾讯云，未验收实体声画或口型。
