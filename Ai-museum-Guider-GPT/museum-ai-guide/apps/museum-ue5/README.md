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

## Interaction protocol V0.1

Agent现提供独立[交互时间线契约](../../contracts/interaction/interaction-plan.schema.json)，
包括response/session/segment ID、语义gesture/gaze/emotion、字幕、受限SSML和估算时间。
[接入与取消协议](../../docs/AC-071-080.md)要求先绑定期待的response_id，丢弃迟到旧响应，
打断时取消cue、字幕及语音，并将语义方向转换到角色局部坐标。

当前插件尚未消费此交互包，也未在UE工具链编译本批功能；Python参考消费者与JSON夹具用于接入前验证。
