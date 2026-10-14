#include "GuideAutoWireComponent.h"

#include "Engine/World.h"
#include "Engine/SkeletalMesh.h"
#include "GameFramework/Actor.h"
#include "Components/SkeletalMeshComponent.h"
#include "TimerManager.h"

#include "GuideDriverSubsystem.h"

DEFINE_LOG_CATEGORY_STATIC(LogGuideAutoWire, Log, All);

UGuideAutoWireComponent::UGuideAutoWireComponent()
{
	PrimaryComponentTick.bCanEverTick = false;
}

UGuideDriverSubsystem* UGuideAutoWireComponent::GetSubsystem() const
{
	const UWorld* World = GetWorld();
	if (!World) return nullptr;
	const UGameInstance* GI = World->GetGameInstance();
	return GI ? GI->GetSubsystem<UGuideDriverSubsystem>() : nullptr;
}

USkeletalMeshComponent* UGuideAutoWireComponent::FindFaceMesh() const
{
	const AActor* Owner = GetOwner();
	if (!Owner) return nullptr;

	TArray<USkeletalMeshComponent*> SkelComps;
	Owner->GetComponents<USkeletalMeshComponent>(SkelComps);

	/* 1) 指定名字优先 */
	if (FaceComponentName != NAME_None)
	{
		for (USkeletalMeshComponent* C : SkelComps)
		{
			if (C && C->GetFName() == FaceComponentName) return C;
		}
	}

	/* 2) 自动探测：组件名或网格资源路径含 "Face"（MetaHuman 构建产物规律） */
	for (USkeletalMeshComponent* C : SkelComps)
	{
		if (!C) continue;
		if (C->GetFName().ToString().Contains(TEXT("Face"))) return C;
		if (const USkeletalMesh* Mesh = C->GetSkeletalMeshAsset())
		{
			if (Mesh->GetPathName().Contains(TEXT("Face"))) return C;
		}
	}

	/* 3) 兜底：第一个骨骼网格（非脸也要有目标可诊断） */
	return SkelComps.Num() > 0 ? SkelComps[0] : nullptr;
}

USkeletalMeshComponent* UGuideAutoWireComponent::FindBodyMesh(const USkeletalMeshComponent* Exclude) const
{
	const AActor* Owner = GetOwner();
	if (!Owner) return nullptr;

	TArray<USkeletalMeshComponent*> SkelComps;
	Owner->GetComponents<USkeletalMeshComponent>(SkelComps);

	/* 1) 指定名字优先 */
	if (BodyComponentName != NAME_None)
	{
		for (USkeletalMeshComponent* C : SkelComps)
		{
			if (C && C->GetFName() == BodyComponentName) return C;
		}
	}

	/* 2) 自动探测：组件名或网格资源路径含 "Body"（MetaHuman 构建产物规律） */
	for (USkeletalMeshComponent* C : SkelComps)
	{
		if (!C || C == Exclude) continue;
		if (C->GetFName().ToString().Contains(TEXT("Body"))) return C;
		if (const USkeletalMesh* Mesh = C->GetSkeletalMeshAsset())
		{
			if (Mesh->GetPathName().Contains(TEXT("BodyMesh"))) return C;
		}
	}

	/* 3) 兜底：排除脸部之外，带网格的第一个 */
	for (USkeletalMeshComponent* C : SkelComps)
	{
		if (C && C != Exclude && C->GetSkeletalMeshAsset()) return C;
	}
	return nullptr;
}

void UGuideAutoWireComponent::BeginPlay()
{
	Super::BeginPlay();

	/* 首帧 MetaHuman 子组件可能未 spawn 完，最多重试 20 次（约 2 秒） */
	RemainingRetries = 20;
	TryWire();
}

void UGuideAutoWireComponent::TryWire()
{
	UGuideDriverSubsystem* Sub = GetSubsystem();
	AActor* Owner = GetOwner();

	if (!Sub || !Owner)
	{
		UE_LOG(LogGuideAutoWire, Warning, TEXT("[GuideAutoWire] Subsystem/Owner 不可用，停止接线"));
		return;
	}

	USkeletalMeshComponent* Face = FindFaceMesh();
	if (!Face)
	{
		if (--RemainingRetries > 0)
		{
			if (UWorld* World = GetWorld())
			{
				World->GetTimerManager().SetTimerForNextTick(
					FTimerDelegate::CreateUObject(this, &UGuideAutoWireComponent::TryWire));
			}
			return;
		}
		UE_LOG(LogGuideAutoWire, Error, TEXT("[GuideAutoWire] %s 上找不到任何骨骼网格组件"), *Owner->GetName());
		return;
	}

	Sub->bHandshakeOnConnect = bHandshakeOnConnect;
	Sub->bAutoDiagnoseOnRegister = bAutoDiagnoseOnRegister;

	if (!Sub->IsLinked())
	{
		Sub->Connect(GatewayUrl);
		UE_LOG(LogGuideAutoWire, Log, TEXT("[GuideAutoWire] 连接网关 %s …"), *GatewayUrl);
	}

	Sub->RegisterFaceTarget(Face);
	UE_LOG(LogGuideAutoWire, Log, TEXT("[GuideAutoWire] 已注册脸部目标：%s（组件 %s）"),
		*Face->GetFName().ToString(), *Owner->GetName());

	/* 身体网格：语义手势（点头/招手/欠身…）写在它上面 */
	if (USkeletalMeshComponent* Body = FindBodyMesh(Face))
	{
		Sub->RegisterBodyTarget(Body);
		UE_LOG(LogGuideAutoWire, Log, TEXT("[GuideAutoWire] 已注册身体目标：%s"), *Body->GetFName().ToString());
	}
	else
	{
		UE_LOG(LogGuideAutoWire, Warning, TEXT("[GuideAutoWire] 未找到身体骨骼网格组件，手势不可用"));
	}

	Sub->DiagnoseFaceTarget();
	UE_LOG(LogGuideAutoWire, Log, TEXT("[GuideAutoWire] 面部命名诊断 matched=%d/%d\n%s"),
		Sub->LastDiagnoseMatched, Sub->LastDiagnoseTotal, *Sub->DiagnosticReport);
}
