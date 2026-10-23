# Local deployment preflight

Run `npm run local:check --` with the same paths, Agent selection and optional ASR/TTS settings flags used by `npm run local --`. The command does not open a server, read browser state, send HTTP requests, record audio or invoke a model. It prints a JSON report and exits with 1 if any local check fails, otherwise 0. Exit 0 can include mock-mode warnings; it is not production acceptance.

```sh
npm run local:check -- --manifest /absolute/path/catalogue.json --media-root /absolute/path/media \
  --agent-origin http://127.0.0.1:8000 --session-id RESOLVER_SESSION_ID \
  --asr-config "$HOME/.config/museum-guide/asr.json" \
  --tts-config "$HOME/.config/museum-guide/tts.json"
```

Set Agent credentials in `MUSEUM_AGENT_API_KEY` as for the runtime. Keys, paths, model-service URLs, session identifiers and vendor errors are excluded from reports. Reports contain only fixed check identifiers, statuses and remediation messages. Treat them as local configuration results.

Checks cover Node >=20, catalogue structure, the speaking default's neutral/look_visitor/front semantics, review/rights/labels/expiry and bytes/hash for every currently approved clip. The Agent check validates explicit mode, URL/credential format and a nonempty session identifier without contacting Resolver. ASR/TTS checks load the private configuration and construct the configured adapter without sending any request. Missing speech configs and an explicitly mocked Agent produce warnings; configured but invalid speech settings fail.

`configured` means no local failure. `voiceConfigured` means every local check passes, including non-mock Agent and both speech configs. Neither establishes cloud permissions, quotas, recognition quality, actual Resolver session existence, browser decoding/playback, physical-device performance, production knowledge accuracy or external asset rights evidence. Those remain `pending` in the acceptance section on every offline run.

## Current delivery evidence

The checked-in production catalogue is empty, so the repository-default material check fails as intended. Synthetic fixtures remain confined to tests; the command does not approve, generate or substitute production assets. Real credentials are not required for automated tests.

Before deployment, provide reviewed production media and knowledge, run this offline check, then separately perform authenticated Agent/Resolver integration, explicit ASR/TTS cloud tests, browser microphone/audio/video tests and acceptance on the intended exhibit terminal. Record results with the deployed versions and provider configuration. Never put keys into reports.
