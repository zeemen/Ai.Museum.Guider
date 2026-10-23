# Compatible ASR provider

`CompatibleAsrProvider` implements end-of-recording transcription through an explicitly configured, user-owned OpenAI-compatible `POST /audio/transcriptions` endpoint. This is batch transcription, not streaming ASR or VAD. The request uses multipart `file` (16kHz mono PCM WAV), `model`, and `response_format=json`, following the [official API contract](https://developers.openai.com/api/reference/resources/audio/subresources/transcriptions/methods/create). Vendor compatibility must be checked with that vendor; no free tier is assumed.

Trusted Node assembly can inject the provider:

```js
import { CompatibleAsrProvider } from '../src/adapters/compatible-asr.js';
const asrProvider = new CompatibleAsrProvider({
  baseUrl: process.env.MUSEUM_ASR_BASE_URL,
  model: process.env.MUSEUM_ASR_MODEL,
  apiKey: process.env.MUSEUM_ASR_API_KEY,
});
const session = await createLocalSession({ ...trustedSessionOptions, asrProvider });
await session.runtime.handleUtterance({ audio });
```

`audio` uses the microphone capture interface: `format: 'pcm_s16le'`, `sampleRate: 16000`, `channels: 1`, and an async iterable of PCM `Uint8Array` frames. Each frame must contain 2–64000 even bytes. Total recording is limited to 60 seconds / 1920000 bytes; browser capture currently limits recordings to 15 seconds. Input and response reads share the provider deadline. Cancellation and timeouts stop waiting even if a vendor or input iterator ignores AbortSignal. Empty input never makes a network request. Responses are bounded to 32KiB with a nonempty transcript of at most 4096 UTF-8 bytes; vendor error bodies are never propagated.

Only HTTPS or loopback HTTP origins are accepted; credentials, query strings and fragments in URLs are rejected. Redirects are disabled. The bearer key remains private to the provider and is not serialized. No transcript or audio is logged by this provider.

The provider emits exactly one normalized final result to `StreamingAsrAdapter`. Local session assembly accepts `asrProvider`; without it the existing mock ASR/text CLI remains unchanged. Injected ASR sessions accept audio input, not the text CLI's `{final: text}` shape.

## Verification and remaining work

Automated coverage verifies multipart WAV structure, model selection, endpoint validation, audio bounds, response bounds, sanitized failures, cancellation and timeout, plus local session PCM → ASR → Agent → browser presenter startup and interruption. These tests use synthetic PCM and a fake transcription endpoint; they do not establish cloud credentials, recognition quality or latency.

The settings page now provides independent ASR configuration and explicit recording transcription. `npm run tts:settings` starts the combined speech settings page. ASR settings are stored separately at `~/.config/museum-guide/asr.json` with mode 0600. Empty keys retain the saved key only at the same endpoint; changing endpoint clears it. Keys never appear in GET responses. Save never calls a model.

Record with the microphone card, stop, then click “发送录音识别”. The authenticated loopback backend accepts at most 15 seconds of raw 16kHz mono PCM (480000 bytes), wraps WAV and uses the saved provider. Cancellation aborts the fetch and provider. Uploads require the page capability and same-origin checks. Concurrent transcriptions return 409. Browser results are rendered with textContent. Audio is kept in page/server memory without writing recordings to disk.

The settings test does not trigger Agent or TTS responses. The guide-session browser push-to-talk path is now connected; see [browser voice](browser-voice.md). Trusted session assembly can already load this saved config through `asrConfigPath`, or accept an injected provider; these sessions require audio input rather than the text CLI shape.

Real Chrome verification covers saving without cloud calls, key masking/reload, endpoint changes, AudioWorklet recording, explicit upload, literal transcript rendering, cancellation, and desktop/mobile layout. Tests use synthetic microphone input and an injected fake transcription endpoint, not a real cloud account.
