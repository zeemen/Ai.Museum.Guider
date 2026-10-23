# Visitor recognition feedback and output-confirmed captions

2026-10-21. The browser no longer waits for the complete answer to finish before showing the recognized question. This is a visitor-experience improvement to the existing click-to-record flow, not streaming ASR, word-level subtitles or a completed natural-dialogue/lipsync implementation.

## Behavior

- After ASR final, the coordinator sends a canonical `ui.voice_update` with phase `recognized`. The page immediately shows “你说：…” while Agent/TTS work continues.
- When the Agent's validated speech plan is ready, phase `answer_ready` installs a bounded segment-ID/text lookup. It changes the preparation status but does not show unplayed answer text as a caption.
- Every browser PCM chunk may carry the existing speech segment ID. After `WebAudioPlayer.write()` confirms that chunk has reached the output clock, the corresponding segment text becomes the current caption. Subsequent chunks keep that segment; a different segment appears only when its own output starts. This is segment-level presentation, not word timing.
- On completion, the current caption clears and the normal final answer remains readable. A cancelled turn does not return a completed answer. On cancel, output stop, expired output lease or connection close, captions clear. Old turn updates and stop notifications cannot resurrect or erase a newer turn's presentation.

Only textContent is used for transcript/captions. No HTML parsing or remote media URL is accepted from text. The voice ticket's trusted planned input turn and generation scope progress updates; the existing authenticated host channel still validates session/trace, per-turn sequence, request/generation and replay rules. Captions do not create or change canonical Context.

## Contracts and ownership

The seven canonical schema files remain unchanged. The internal browser host schema adds:

- `ui.voice_update`: no-reply system event with a unique request ID, voice generation, `recognized`/`answer_ready`, recognized text and the minimal segment-ID/text list. Text is capped at 4096 UTF-8 bytes, 32 segments and 32768 UTF-8 bytes for the plan. Informational queued updates are capped independently at four; audio/video control messages are never discarded to make room.
- Optional `segment_id` on `audio.chunk`, forwarded from StreamingTtsAdapter's write request. Older chunks without it still play normally; missing IDs do not invent captions.

The coordinator remains the sole sequence allocator. Informational updates consume no response reservation or pending ACK slot. Browser receipt bookkeeping does not grow per progress message. Shared host validation runs before delivery handling.

`VoicePresentation` owns only transcript/caption/status display and bounded per-turn segment state. It accepts output only for its current, enabled turn and a known segment ID. It resets on a new recording and disables the current presentation on stop. WebAudio stop notifications now carry the stopped turn and generation, including lease expiry, so asynchronous cleanup cannot clear a different turn.

## Verification and limits

Unit/integration coverage verifies early recognition, no caption before output, matching segment changes, plain-text rendering, cancelled/old-turn isolation, bounded host updates, canonical sequence transport and scoped stop notifications. Existing host audio, cancellation, session and protocol regressions remain covered.

Chrome 155 tests use a real AudioWorklet, real WebAudio output clock, video decoding and synthetic source media through Tencent native adapters with fake HTTP. TTS is deliberately held after ASR: the question appears while captions remain empty; releasing TTS shows the caption only after output confirmation. The flow also covers cancellation during ASR and playback, another successful turn, late microphone permissions, desktop/mobile layout and zero console errors. Test images are color-bar video fixtures, not approved guide assets. Browser screenshots are stored outside the repository.

No cloud entitlement, physical speaker output, mouth synchronization, per-word timing, curated museum answer quality, complete five-stage guide or field naturalness is accepted by these tests. Those remain on the product-alignment checklist.
