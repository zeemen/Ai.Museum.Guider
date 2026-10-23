# Default speech provider: Tencent Cloud

Product decision, 2026-10-19: new ASR and TTS settings default to Tencent Cloud speech. Users retain provider selection: TTS supports Tencent, Doubao and OpenAI-compatible speech endpoints; ASR supports Tencent and OpenAI-compatible transcription endpoints. Existing saved provider choices are loaded unchanged. No configuration files are automatically rewritten or credentials migrated between suppliers. Mock adapters remain explicit local/test scaffolding and do not silently substitute for a failed real provider.

## Configure and test

Run `npm run tts:settings`, open the printed local capability URL, and save Tencent credentials separately in the TTS and ASR sections. Both use Tencent Cloud `SecretId` and `SecretKey` rather than a bearer API Key. The same cloud credential pair can be entered in both sections if it has the corresponding service permissions. Both cloud services must be enabled in the user's account. Saving does not call Tencent; generating a preview or explicitly sending a recording does. Permissions, quotas and charges must be verified in the user's console; no free or unlimited service is assumed.

New TTS settings use `model: "1"` (Tencent ModelType), `voice: "501001"` (智兰) and a fixed Tencent endpoint. The current normalized playback path uses 24kHz mono S16LE PCM, so alternative voice IDs must also support 24kHz. New ASR settings use `model: "16k_zh"` for the existing 16kHz mono microphone input; users may choose other supported 16k engines. Unsupported engines/voices fail explicitly rather than changing supplier or format automatically.

The saved files remain `~/.config/museum-guide/tts.json` and `~/.config/museum-guide/asr.json`, mode 0600. Tencent records include `provider: "tencent"`, `model`, `baseUrl: ""`, `secretId`, `secretKey`, and an empty legacy `apiKey` field; TTS also includes `voice`. Do not copy real credentials into source, tickets, screenshots or command arguments. GET/save responses omit both components of the credential pair and return boolean presence flags only. Empty credential inputs retain a saved pair only for the same supplier/account. Changing SecretId with an empty SecretKey clears the old key; the explicit clear checkbox removes both. Changing supplier never transfers the pair or bearer key.

Start local guide sessions with the same `--asr-config` and `--tts-config` flags described in [browser voice](browser-voice.md). A running session keeps its selected provider; settings apply when a new session starts. CLI runs without real speech configs continue to be deliberately mock-only and are reported as such by `local:check`.

## Native integration

The backend implements Tencent Cloud API 3.0 TC3-HMAC-SHA256 signing using Node crypto, UTC dates, signed content-type/host/action, and fixed HTTPS endpoints. No Tencent secrets or signing operation are exposed to browser code. Redirects are disabled and upstream error messages are sanitized.

- ASR calls `SentenceRecognition`, version `2019-06-14`, with SourceType=1, VoiceFormat=pcm, EngSerViceType from settings, base64 PCM Data and decoded DataLen. It emits one final normalized transcript; this is end-of-recording recognition, not streaming or automatic VAD. Input limit is 60 seconds / 1920000 bytes at adapter level and 15 seconds in browser capture. Responses are limited to 32KiB and transcripts to 4096 UTF-8 bytes.
- TTS calls `TextToVoice`, version `2019-08-23`, with ModelType=1, numeric VoiceType, SampleRate=24000, Codec=pcm and unique SessionId. It validates returned session correlation and canonical base64 PCM. Long speech segments are split sequentially at conservative 150-byte UTF-8 boundaries, preserving Unicode. Output per segment is limited to 2880000 PCM bytes. Text chunking may affect prosody and needs listening acceptance. There are no retries or calls to a different supplier on failure.
- Each provider has a shared 60-second operation deadline covering input, network and reads across its requests. Cancellation prevents subsequent chunks, aborts HTTP and promptly settles even uncooperative fetch/input implementations. Late responses are cancelled. Existing runtime generation checks, output stop acknowledgements and browser playback leases remain in effect.

Official references: [SentenceRecognition](https://cloud.tencent.com/document/api/1093/35646), [TextToVoice](https://cloud.tencent.com/document/api/1073/37995), [TC3 signing](https://cloud.tencent.com/document/api/213/30654), [voice catalogue](https://cloud.tencent.com/document/product/1073/92668).

## Verification boundary

Tests cover an independent signing vector, fixed endpoints/action/version, payloads, Unicode-safe text splitting, bounds, malformed responses, vendor errors, timeout/cancellation/late response cleanup, private configuration and credential switching, legacy suppliers, and authenticated settings preview/transcription. Real Chrome verification covers default selections, native request routing through injected fake HTTP, explicit preview/recording, supplier switching/save/reload, credential masking and mobile layout. A separate Chrome guide session exercises native Tencent adapters through injected HTTP with actual AudioWorklet/WebAudio/video decoding, cancellation and a successful subsequent turn.

No real Tencent account was used. Actual credentials, cloud entitlements/voice permissions, recognition accuracy, prosody, latency and exhibit hardware remain unverified. Production media approval is still separate from these synthetic fixtures.
