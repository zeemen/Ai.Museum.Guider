#include "MuseumRealtimeComponent.h"
#include "IWebSocket.h"
#include "WebSocketsModule.h"
#include "Dom/JsonObject.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "Misc/Base64.h"
#include "Misc/DateTime.h"
#include "Misc/Guid.h"

void UMuseumRealtimeComponent::SetState(EMuseumAvatarState NewState)
{
    State = NewState;
    OnStateChanged.Broadcast(State);
}
void UMuseumRealtimeComponent::Connect(const FString& URL)
{
    Disconnect();
    Socket = FWebSocketsModule::Get().CreateWebSocket(URL);
    Socket->OnMessage().AddUObject(this, &UMuseumRealtimeComponent::Receive);
    Socket->OnConnectionError().AddWeakLambda(this, [this](const FString& Error) {
        SessionId.Empty();
        if (!ActiveTurn.IsEmpty()) OnCancelPlayback.Broadcast(ActiveTurn);
        ActiveTurn.Empty(); SetState(EMuseumAvatarState::IDLE); OnError.Broadcast(Error);
    });
    Socket->OnClosed().AddWeakLambda(this, [this](int32 Code, const FString& Reason, bool bClean) {
        SessionId.Empty();
        if (!ActiveTurn.IsEmpty()) OnCancelPlayback.Broadcast(ActiveTurn);
        ActiveTurn.Empty(); SetState(EMuseumAvatarState::IDLE);
    });
    Socket->Connect();
}
void UMuseumRealtimeComponent::Disconnect()
{
    if (Socket) {
        Socket->OnMessage().RemoveAll(this); Socket->OnConnectionError().RemoveAll(this); Socket->OnClosed().RemoveAll(this);
        Socket->Close(); Socket.Reset();
    }
    if (!ActiveTurn.IsEmpty()) OnCancelPlayback.Broadcast(ActiveTurn);
    SessionId.Empty(); ActiveTurn.Empty(); CancelledTurns.Empty(); SetState(EMuseumAvatarState::IDLE);
}
void UMuseumRealtimeComponent::EndPlay(const EEndPlayReason::Type Reason)
{
    Disconnect(); Super::EndPlay(Reason);
}
void UMuseumRealtimeComponent::Send(const FString& Event, const TSharedRef<FJsonObject>& Payload)
{
    if (!Socket || !Socket->IsConnected() || SessionId.IsEmpty()) return;
    auto Root = MakeShared<FJsonObject>();
    Root->SetStringField(TEXT("schema"), TEXT("museum-event/1.0"));
    Root->SetStringField(TEXT("event"), Event);
    Root->SetStringField(TEXT("event_id"), FGuid::NewGuid().ToString());
    Root->SetStringField(TEXT("timestamp"), FDateTime::UtcNow().ToIso8601());
    Root->SetStringField(TEXT("session_id"), SessionId);
    Root->SetObjectField(TEXT("payload"), Payload);
    FString Message;
    FJsonSerializer::Serialize(Root.ToSharedRef(), TJsonWriterFactory<>::Create(&Message));
    Socket->Send(Message);
}
void UMuseumRealtimeComponent::SendText(const FString& Text)
{
    auto Payload = MakeShared<FJsonObject>(); Payload->SetStringField(TEXT("text"), Text); Send(TEXT("user.text"), Payload);
}
void UMuseumRealtimeComponent::SendPCM(const TArray<uint8>& PCM)
{
    if (PCM.Num() == 0 || PCM.Num() % 2 != 0 || PCM.Num() > 6400) return;
    auto Payload = MakeShared<FJsonObject>(); Payload->SetStringField(TEXT("pcm"), FBase64::Encode(PCM)); Send(TEXT("audio.frame"), Payload);
}
void UMuseumRealtimeComponent::StopConversation()
{
    Send(TEXT("conversation.stop"), MakeShared<FJsonObject>());
    if (!ActiveTurn.IsEmpty()) { CancelledTurns.Add(ActiveTurn); OnCancelPlayback.Broadcast(ActiveTurn); }
}
void UMuseumRealtimeComponent::AcknowledgePlaybackStopped(const FString& TurnId)
{
    auto Payload = MakeShared<FJsonObject>(); Payload->SetStringField(TEXT("turn_id"), TurnId); Send(TEXT("playback.stopped"), Payload);
    if (ActiveTurn == TurnId) ActiveTurn.Empty();
}
void UMuseumRealtimeComponent::Receive(const FString& Message)
{
    TSharedPtr<FJsonObject> Root;
    if (!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Message), Root) || !Root.IsValid()) return;
    FString Schema, Event, IncomingSession;
    const TSharedPtr<FJsonObject>* Payload;
    if (!Root->TryGetStringField(TEXT("schema"), Schema) || Schema != TEXT("museum-event/1.0") ||
        !Root->TryGetStringField(TEXT("event"), Event) || !Root->TryGetStringField(TEXT("session_id"), IncomingSession) ||
        !Root->TryGetObjectField(TEXT("payload"), Payload)) return;
    if (Event == TEXT("session.ready")) { SessionId = IncomingSession; return; }
    if (SessionId.IsEmpty() || SessionId != IncomingSession) return;
    FString TurnId;
    (*Payload)->TryGetStringField(TEXT("turn_id"), TurnId);
    if (Event == TEXT("speech.cancelled")) {
        if (TurnId.IsEmpty()) return;
        CancelledTurns.Add(TurnId);
        OnCancelPlayback.Broadcast(TurnId); // explicit ACK only after playback is flushed
    } else if (Event == TEXT("speech.audio")) {
        FString Encoded, Encoding; double Rate;
        if (TurnId.IsEmpty() || CancelledTurns.Contains(TurnId) ||
            !(*Payload)->TryGetStringField(TEXT("pcm"), Encoded) ||
            !(*Payload)->TryGetStringField(TEXT("encoding"), Encoding) || Encoding != TEXT("pcm_s16le") ||
            !(*Payload)->TryGetNumberField(TEXT("sample_rate"), Rate) || Rate != 16000) return;
        TArray<uint8> PCM;
        if (!FBase64::Decode(Encoded, PCM) || PCM.Num() % 2 != 0) return;
        if (ActiveTurn != TurnId && CancelledTurns.Num() > 64) CancelledTurns.Empty();
        ActiveTurn = TurnId; OnAudio.Broadcast(TurnId, PCM);
    } else if (Event == TEXT("speech.finished")) {
        if (TurnId == ActiveTurn && !CancelledTurns.Contains(TurnId)) OnSpeechFinished.Broadcast(TurnId);
    } else if (Event == TEXT("avatar.state")) {
        FString Value;
        if (!(*Payload)->TryGetStringField(TEXT("state"), Value)) return;
        if (Value == TEXT("IDLE")) SetState(EMuseumAvatarState::IDLE);
        else if (Value == TEXT("LISTENING")) SetState(EMuseumAvatarState::LISTENING);
        else if (Value == TEXT("THINKING")) SetState(EMuseumAvatarState::THINKING);
        else if (Value == TEXT("SPEAKING")) SetState(EMuseumAvatarState::SPEAKING);
        else if (Value == TEXT("INTERRUPTED")) SetState(EMuseumAvatarState::INTERRUPTED);
    } else if (Event == TEXT("error")) {
        FString Code; if ((*Payload)->TryGetStringField(TEXT("code"), Code)) OnError.Broadcast(Code);
    }
}
