#pragma once
#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "MuseumRealtimeComponent.generated.h"

class IWebSocket;
UENUM(BlueprintType)
enum class EMuseumAvatarState : uint8 { IDLE, LISTENING, THINKING, SPEAKING, INTERRUPTED };
DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FMuseumStateChanged, EMuseumAvatarState, State);
DECLARE_DYNAMIC_MULTICAST_DELEGATE_TwoParams(FMuseumAudio, const FString&, TurnId, const TArray<uint8>&, PCM);
DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FMuseumTurnEvent, const FString&, TurnId);
DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FMuseumError, const FString&, Reason);

UCLASS(ClassGroup=(Museum), meta=(BlueprintSpawnableComponent))
class MUSEUMREALTIME_API UMuseumRealtimeComponent : public UActorComponent
{
    GENERATED_BODY()
public:
    UPROPERTY(BlueprintReadOnly) EMuseumAvatarState State = EMuseumAvatarState::IDLE;
    UPROPERTY(BlueprintAssignable) FMuseumStateChanged OnStateChanged;
    UPROPERTY(BlueprintAssignable) FMuseumAudio OnAudio;
    // Blueprint must stop sound and empty ALL queued PCM before AcknowledgePlaybackStopped.
    UPROPERTY(BlueprintAssignable) FMuseumTurnEvent OnCancelPlayback;
    UPROPERTY(BlueprintAssignable) FMuseumTurnEvent OnSpeechFinished;
    UPROPERTY(BlueprintAssignable) FMuseumError OnError;
    UFUNCTION(BlueprintCallable) void Connect(const FString& URL);
    UFUNCTION(BlueprintCallable) void Disconnect();
    UFUNCTION(BlueprintCallable) void SendText(const FString& Text);
    UFUNCTION(BlueprintCallable) void SendPCM(const TArray<uint8>& PCM);
    UFUNCTION(BlueprintCallable) void StopConversation();
    UFUNCTION(BlueprintCallable) void AcknowledgePlaybackStopped(const FString& TurnId);
protected:
    virtual void EndPlay(const EEndPlayReason::Type EndPlayReason) override;
private:
    TSharedPtr<IWebSocket> Socket;
    FString SessionId;
    FString ActiveTurn;
    TSet<FString> CancelledTurns;
    void Receive(const FString& Message);
    void Send(const FString& Event, const TSharedRef<class FJsonObject>& Payload);
    void SetState(EMuseumAvatarState NewState);
};
