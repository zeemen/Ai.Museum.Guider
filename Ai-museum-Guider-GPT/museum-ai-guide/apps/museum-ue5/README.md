# Museum Realtime UE5 plugin skeleton (AC-007 / AC-008)

Copy `Plugins/MuseumRealtime` to the Plugins folder of an existing UE5 C++ project.
Enable MuseumRealtime, regenerate project files, build, and add MuseumRealtimeComponent
on the guide actor. No Unreal engine or .uproject was available in this workspace;
UHT, C++ compilation, packaged build, and animation behavior remain unverified.

1. Start the local Python server (see ../../docs/AC-007-020.md).
2. BeginPlay → Connect("ws://127.0.0.1:8105"). Wait for session.ready internally.
3. OnStateChanged → your Animation Blueprint's five-state transition variable.
4. OnAudio → enqueue mono PCM16 at 16kHz in your procedural audio player.
5. OnCancelPlayback → Stop sound, flush all queued PCM, clear lip-sync frames,
   then AcknowledgePlaybackStopped(TurnId). Do not ACK before the device queue is flushed.
6. OnSpeechFinished → wait until the audio queue drains, then ACK with that TurnId.
7. Feed microphone PCM20ms frames to SendPCM, including silence; resample to16kHz first.
8. StopConversation is a button/voice-control seam; SendText exercises the mock without a microphone.

The component consumes typed state/audio events only and does not parse prompts or
own museum business logic. It rejects wrong sessions, unknown avatar states, incompatible
audio formats and cancelled-turn audio. Disconnect clears playback and resets IDLE.
No automatic reconnect is provided: reconnect creates a new session and requires an
explicit Connect call. Bind OnError to your local debug UI.

OnCancelPlayback may repeat for a local stop and the server cancellation; queue flush
must be idempotent. The socket must be driven on the game thread. Production reconnect,
authentication, real ASR/TTS, sound playback and A2F integration belong to the host project.

API references: [FWebSocketsModule](https://dev.epicgames.com/documentation/en-us/unreal-engine/API/Runtime/WebSockets/FWebSocketsModule),
[IWebSocket](https://dev.epicgames.com/documentation/unreal-engine/API/Runtime/WebSockets/IWebSocket).
