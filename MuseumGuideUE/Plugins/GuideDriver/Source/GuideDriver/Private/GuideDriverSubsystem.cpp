/* GuideDriverSubsystem 实现：只做"接线"，逻辑都在 GuideCore（可单测）。
 *
 * 设计原则：
 *   - 协议语义（校验/去重/门控/口型/混合）全部在 GuideCore，本文件不做业务判断
 *   - 对资产的命名差异一律"实测 + 可配"，不写死 MetaHuman 的名字
 */

#include "GuideDriverSubsystem.h"
#include "GuideFaceAnimInstance.h"
#include "GuideBodyAnimInstance.h"

#include "Engine/GameInstance.h"
#include "Engine/World.h"
#include "Engine/SkeletalMesh.h"
#include "EngineUtils.h"
#include "Camera/CameraActor.h"
#include "GameFramework/Actor.h"
#include "GameFramework/Pawn.h"
#include "GameFramework/PlayerController.h"
#include "Animation/AnimInstance.h"
#include "Animation/MorphTarget.h"
#include "Components/SkeletalMeshComponent.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/StaticMesh.h"
#include "NiagaraComponent.h"
#include "GroomComponent.h"
#include "HAL/PlatformTime.h"
#include "IWebSocket.h"
#include "Misc/DateTime.h"
#include "Modules/ModuleManager.h"
#include "TimerManager.h"
#include "WebSocketsModule.h"

using namespace guide;

namespace GuideConv
{
	static std::string ToUtf8(const FString& In) { return std::string(TCHAR_TO_UTF8(*In)); }
	static FString FromUtf8(const std::string& In) { return FString(UTF8_TO_TCHAR(In.c_str())); }
}

/* ============================ 生命周期 ============================ */

void UGuideDriverSubsystem::Initialize(FSubsystemCollectionBase& Collection)
{
	Super::Initialize(Collection);
	LipSmoother = CurveSmoother(LipSmoothRate);
	ExprSmoother = CurveSmoother(ExpressionSmoothRate);
	/* 视线平滑：显式较快（默认 0.35@30Hz 观感拖沓；交互场景要跟手） */
	GazeSmoother = CurveSmoother(0.5f);

	/* 标签自动接线：世界初始化完成后延迟扫描（组件/标签此时已就绪） */
	FWorldDelegates::OnPostWorldInitialization.AddUObject(this, &UGuideDriverSubsystem::HandleWorldInit);
}

void UGuideDriverSubsystem::Deinitialize()
{
	FWorldDelegates::OnPostWorldInitialization.RemoveAll(this);
	Disconnect();
	Super::Deinitialize();
}

/* ============================ 标签自动接线 ============================ */

void UGuideDriverSubsystem::HandleWorldInit(UWorld* World, const UWorld::InitializationValues IVS)
{
	if (!bAutoWireFromTags || !World) return;
	TWeakObjectPtr<UWorld> WorldPtr(World);
	World->GetTimerManager().SetTimerForNextTick(
		FTimerDelegate::CreateUObject(this, &UGuideDriverSubsystem::AutoWireWorld, WorldPtr));

	/* 展台固定机位：仅游戏世界生效；PlayerController 稍后才就绪，故带重试 */
	if (bAutoKioskCamera && World->IsGameWorld())
	{
		KioskRetriesLeft = 20;
		World->GetTimerManager().SetTimerForNextTick(
			FTimerDelegate::CreateUObject(this, &UGuideDriverSubsystem::ApplyKioskCamera, WorldPtr));
	}
}

void UGuideDriverSubsystem::ApplyKioskCamera(TWeakObjectPtr<UWorld> WorldPtr)
{
	UWorld* World = WorldPtr.Get();
	if (!World || !bAutoKioskCamera) return;

	AActor* CamActor = nullptr;
	for (TActorIterator<ACameraActor> It(World); It; ++It)
	{
		if (*It && (*It)->ActorHasTag(TEXT("GuideCamera"))) { CamActor = *It; break; }
	}
	APlayerController* PC = World->GetFirstPlayerController();

	if (!CamActor || !PC)
	{
		if (--KioskRetriesLeft > 0)
		{
			World->GetTimerManager().SetTimerForNextTick(
				FTimerDelegate::CreateUObject(this, &UGuideDriverSubsystem::ApplyKioskCamera, WorldPtr));
		}
		return;
	}

	PC->SetViewTarget(CamActor);
	PC->DisableInput(PC);
	UE_LOG(LogTemp, Log, TEXT("[GuideDriver] 展台固定机位已锁定：%s（键鼠输入已禁用）"), *CamActor->GetName());
}

USkeletalMeshComponent* UGuideDriverSubsystem::FindFaceMeshOn(AActor* Owner) const
{
	TArray<USkeletalMeshComponent*> SkelComps;
	Owner->GetComponents<USkeletalMeshComponent>(SkelComps);

	for (USkeletalMeshComponent* C : SkelComps)
	{
		if (!C) continue;
		if (C->GetFName().ToString().Contains(AutoWireFaceKeyword)) return C;
		if (const USkeletalMesh* Mesh = C->GetSkeletalMeshAsset())
		{
			if (Mesh->GetPathName().Contains(AutoWireFaceKeyword)) return C;
		}
	}
	return SkelComps.Num() > 0 ? SkelComps[0] : nullptr;
}

/* 身体网格：语义手势的落点。排除已选中的脸部组件，优先组件名/资源路径含 "Body"。 */
static USkeletalMeshComponent* FindBodyMeshOnActor(AActor* Owner, const USkeletalMeshComponent* Exclude)
{
	if (!Owner) return nullptr;
	TArray<USkeletalMeshComponent*> SkelComps;
	Owner->GetComponents<USkeletalMeshComponent>(SkelComps);

	for (USkeletalMeshComponent* C : SkelComps)
	{
		if (!C || C == Exclude) continue;
		if (C->GetFName().ToString().Contains(TEXT("Body"))) return C;
		if (const USkeletalMesh* Mesh = C->GetSkeletalMeshAsset())
		{
			if (Mesh->GetPathName().Contains(TEXT("BodyMesh"))) return C;
		}
	}
	for (USkeletalMeshComponent* C : SkelComps)
	{
		if (C && C != Exclude && C->GetSkeletalMeshAsset()) return C;
	}
	return nullptr;
}

void UGuideDriverSubsystem::AutoWireWorld(TWeakObjectPtr<UWorld> WorldPtr)
{
	const UWorld* World = WorldPtr.Get();
	if (!World || World->bIsTearingDown || !bAutoWireFromTags) return;

	bool bWiredAny = false;
	for (TActorIterator<AActor> It(World); It; ++It)
	{
		AActor* Actor = *It;
		if (!Actor || !Actor->ActorHasTag(TEXT("GuideAutoWire"))) continue;

		USkeletalMeshComponent* Face = FindFaceMeshOn(Actor);
		if (!Face)
		{
			UE_LOG(LogTemp, Warning, TEXT("[GuideDriver] 自动接线：%s 带 GuideAutoWire 标签但无骨骼网格"), *Actor->GetName());
			continue;
		}
		if (!IsLinked()) Connect(AutoWireUrl);
		RegisterFaceTarget(Face);

		/* 身体网格（语义手势落点） */
		if (USkeletalMeshComponent* Body = FindBodyMeshOnActor(Actor, Face))
		{
			RegisterBodyTarget(Body);
			UE_LOG(LogTemp, Log, TEXT("[GuideDriver] 自动接线完成：%s ← 身体组件 %s（语义手势）"),
				*Actor->GetName(), *Body->GetFName().ToString());
		}
		else
		{
			UE_LOG(LogTemp, Warning, TEXT("[GuideDriver] 自动接线：%s 未找到身体骨骼网格，手势不可用"), *Actor->GetName());
		}

		/* 关闭毛发 loose 模拟：MetaHuman 默认毛/发丝的 groom 模拟在
		 * 游戏模式下会失稳炸开（编辑器静态世界不炸，仅 -game 出现）。
		 * 关闭后发丝仍按绑定跟随骨骼，只少了飘动。 */
		TArray<UGroomComponent*> Grooms;
		Actor->GetComponents<UGroomComponent>(Grooms);
		for (UGroomComponent* G : Grooms)
		{
			if (G) { G->SetEnableSimulation(false); }
		}
		if (Grooms.Num() > 0)
		{
			UE_LOG(LogTemp, Log, TEXT("[GuideDriver] 已关闭 %d 个毛发组件的 loose 模拟"), Grooms.Num());
		}

		/* 毛发跟随修复（2026-10-09 导览综合测试发现）：
		 * 实测 bow/present 期间发丝冻结在身体空间（暗像素质心不动），
		 * 手势结束才回到头上 —— 即 groom 的实际锚点不跟随头部运动。
		 * （BP 模板 attach=Face，但 -game 运行时实际层级/绝对标志不符。）
		 * 修复：统一把全部 GroomComponent 重挂到 Face 组件——
		 *   1) 清 absolute 变换标志（绝对定位时 attach 不随父级走）；
		 *   2) KeepWorldTransform 挂到 Face：待机瞬间视觉位置不变，
		 *      之后头部怎么动（鞠躬/转头）发丝都刚性跟随。
		 * 顺带打印 Face 自身挂载链，便于诊断。 */
		{
			UE_LOG(LogTemp, Log, TEXT("[GuideDriver] Face 挂载链：parent=%s socket=%s absLoc=%d absRot=%d absScale=%d"),
				Face->GetAttachParent() ? *Face->GetAttachParent()->GetName() : TEXT("<null>"),
				*Face->GetAttachSocketName().ToString(),
				Face->IsUsingAbsoluteLocation() ? 1 : 0,
				Face->IsUsingAbsoluteRotation() ? 1 : 0,
				Face->IsUsingAbsoluteScale() ? 1 : 0);

			int32 Reattached = 0;
			for (UGroomComponent* G : Grooms)
			{
				if (!G) continue;
				const bool bAbs = G->IsUsingAbsoluteLocation() ||
					G->IsUsingAbsoluteRotation() || G->IsUsingAbsoluteScale();
				if (!bAbs && G->GetAttachParent() == Face) continue; /* 已正确跟随 */

				USceneComponent* OldP = G->GetAttachParent();
				const FString OldPName = OldP ? OldP->GetName() : FString(TEXT("<null>"));
				G->SetAbsolute(false, false, false);
				G->AttachToComponent(Face, FAttachmentTransformRules::KeepWorldTransform);
				UE_LOG(LogTemp, Log, TEXT("[GuideDriver] Groom[%s] 重挂：parent %s → Face（abs标志已清除，KeepWorld）"),
					*G->GetFName().ToString(), *OldPName);
				++Reattached;
			}
			if (Reattached > 0)
			{
				UE_LOG(LogTemp, Log, TEXT("[GuideDriver] 已重挂 %d/%d 个毛发组件到 Face（修复发丝不跟随头部）"),
					Reattached, Grooms.Num());
			}
			else if (Grooms.Num() > 0)
			{
				UE_LOG(LogTemp, Log, TEXT("[GuideDriver] %d 个毛发组件均已挂在 Face 且无绝对标志，无需重挂"), Grooms.Num());
			}
		}

		/* 防护：禁用全部骨骼网格组件的布料模拟（MetaHuman 服装布料
		 * 在 -game 低帧率/大时间步长下可能失稳，保险起见统一关闭；
		 * 资产层 mesh_clothing_assets 为空时为 no-op）。 */
		{
			TArray<USkeletalMeshComponent*> Skels;
			Actor->GetComponents<USkeletalMeshComponent>(Skels);
			for (USkeletalMeshComponent* S : Skels)
			{
				if (S) S->bDisableClothSimulation = true;
			}
		}

		/* 防护：停用全部 Niagara 粒子组件（MetaHuman 头发/美容的粒子
		 * 系统在展台静态展示下不参与表现，停用以避免粒子失稳）。 */
		{
			TArray<UNiagaraComponent*> Nias;
			Actor->GetComponents<UNiagaraComponent>(Nias);
			for (UNiagaraComponent* N : Nias)
			{
				if (N) { N->Deactivate(); N->SetVisibility(false, true); }
			}
			if (Nias.Num() > 0)
			{
				UE_LOG(LogTemp, Log, TEXT("[GuideDriver] 已停用 %d 个 Niagara 组件"), Nias.Num());
			}
		}

		/* 隔离诊断（临时）：按 IsoComponent 配置隐藏匹配的组件，
		 * 用于定位 -game 下的巨型球体。支持逗号分隔多项与特殊值：
		 *   Groom = 全部毛发组件；All = 全部图元组件。命令行覆盖示例：
		 *   -ini:Game:[/Script/GuideDriver.GuideDriverSubsystem]:IsoComponent="Body" */
		if (!IsoComponent.IsEmpty())
		{
			TArray<FString> Tokens;
			int32 Hidden = 0;
			IsoComponent.ParseIntoArray(Tokens, TEXT(","), true);
			auto WantHide = [&Tokens](const FString& N)
			{
				for (const FString& T : Tokens)
					if (T == N || T == TEXT("All")) return true;
				return false;
			};
			TArray<UPrimitiveComponent*> Prims;
			Actor->GetComponents<UPrimitiveComponent>(Prims);
			for (UPrimitiveComponent* P : Prims)
			{
				if (P && (WantHide(P->GetFName().ToString()) ||
					(Tokens.Contains(TEXT("Groom")) && Cast<UGroomComponent>(P))))
				{
					P->SetVisibility(false, true);
					++Hidden;
				}
			}
			UE_LOG(LogTemp, Log, TEXT("[GuideDriver] 隔离模式：%s → 隐藏 %d 个组件"), *IsoComponent, Hidden);
		}

		bWiredAny = true;
		UE_LOG(LogTemp, Log, TEXT("[GuideDriver] 自动接线完成：%s ← 脸部组件 %s"),
			*Actor->GetName(), *Face->GetFName().ToString());
	}
	if (bWiredAny) UE_LOG(LogTemp, Log, TEXT("[GuideDriver] 标签自动接线：本世界完成"));

	/* 临时诊断：6 秒后（运行时演员已全部生成）dump 全世界场景，定位巨型球体 */
	if (UWorld* W2 = GetGameInstance() ? GetGameInstance()->GetWorld() : nullptr)
	{
		W2->GetTimerManager().SetTimer(DumpSceneHandle,
			FTimerDelegate::CreateWeakLambda(this, [this]() { DumpSceneDiag(); }), 6.0f, false);
	}
}

/* 毛发跟随修复：把被 MetaHuman 蓝图后期挪走的 GroomComponent 拉回 Face。
 * 启动 frame[0] 检查时层级是对的（attach=Face），但实测 bow/转头期间
 * 发丝冻结在身体空间 —— 说明蓝图的 BeginPlay/ConstructionScript 在
 * 我们检查之后重新挂载了组件。此处由 TickSpeak 每秒调用一次，持续纠偏。 */
void UGuideDriverSubsystem::EnsureGroomsFollowFace()
{
	USkeletalMeshComponent* Face = FaceTarget.Get();
	AActor* Owner = Face ? Face->GetOwner() : nullptr;
	if (!Face || !Owner) return;

	TArray<UGroomComponent*> Grooms;
	Owner->GetComponents<UGroomComponent>(Grooms);

	/* 诊断：持续观察 Face 自身挂载状态（前 10 次巡检打印），
	 * 验证"Face 在运行时被 MetaHuman 蓝图挂到头骨"假设。 */
	if (FaceAttachLogCount < 10)
	{
		++FaceAttachLogCount;
		UE_LOG(LogTemp, Log, TEXT("[GuideDriver][巡检] Face: parent=%s socket=%s world=%s"),
			Face->GetAttachParent() ? *Face->GetAttachParent()->GetName() : TEXT("<null>"),
			*Face->GetAttachSocketName().ToString(),
			*Face->GetComponentTransform().GetTranslation().ToText().ToString());
	}

	for (UGroomComponent* G : Grooms)
	{
		if (!G) continue;
		/* 已挂到 Body head 骨骼的 groom 由引擎跟随，不要拉回 Face */
		if (bGroomRelayReady && G->GetAttachParent() == BodyTarget.Get()) continue;
		const bool bAbs = G->IsUsingAbsoluteLocation() ||
			G->IsUsingAbsoluteRotation() || G->IsUsingAbsoluteScale();
		if (!bAbs && G->GetAttachParent() == Face) continue; /* 跟随正常 */

		USceneComponent* OldP = G->GetAttachParent();
		const FString OldPName = OldP ? OldP->GetName() : FString(TEXT("<null>"));
		G->SetAbsolute(false, false, false);
		G->AttachToComponent(Face, FAttachmentTransformRules::KeepWorldTransform);
		if (!GroomsLogged.Contains(G->GetFName()))
		{
			GroomsLogged.Add(G->GetFName());
			UE_LOG(LogTemp, Log, TEXT("[GuideDriver] Groom[%s] 重挂回 Face：原 parent=%s（abs标志已清除，KeepWorld）——发丝恢复跟随头部"),
				*G->GetFName().ToString(), *OldPName);
		}
	}

	/* 层级巡检通过且 Body 就绪后，建立 head 骨骼跟随中继（一次性）。
	 * 必须等头部骨骼进入稳定待机：世界加载后角色还在 A-pose → 待机
	 * 混合中，过早 KeepWorld 捕获会把混合中的姿态固化为偏移，
	 * 导致头发整体错位（露头皮）。要求：至少 5 次巡检（约 5s）后、
	 * 且 head 世界变换连续 3 次位移 < 0.5cm 才挂载。 */
	++GroomInspectCount;
	if (!bGroomRelayReady && BodyTarget.IsValid() &&
		BodyTarget->GetSkeletalMeshAsset() &&
		GroomInspectCount >= 5)
	{
		const FTransform HeadNow = BodyTarget->GetSocketTransform(TEXT("head"), RTS_World);
		if (HeadNow.GetTranslation().Size() > KINDA_SMALL_NUMBER)
		{
			if (bHasLastHeadForSetup &&
				(HeadNow.GetTranslation() - LastHeadForSetup).Size() < 0.5f)
			{
				++HeadStableCount;
				if (HeadStableCount >= 3)
				{
					SetupGroomHeadRelay();
				}
			}
			else
			{
				HeadStableCount = 0;
			}
			bHasLastHeadForSetup = true;
			LastHeadForSetup = HeadNow.GetTranslation();
		}
	}
}

/* 毛发跟随 —— 把 groom 直接挂到 Body 的 head 骨骼 socket（一次挂载，
 * 之后由引擎变换链每帧跟随骨骼，无定时器竞争）。
 * 背景：MetaHuman groom 的 binding 在 -game 下不生效（发丝以组件空间
 * 刚体渲染），groom 挂在 Face 组件上而 Face 组件恒定不动，导致鞠躬/
 * 转头时头发冻结。30Hz 定时器 SetWorldTransform 的写入会被 groom
 * 渲染状态吞掉（实测无效），骨骼 socket 挂载是引擎标准路径。 */
void UGuideDriverSubsystem::SetupGroomHeadRelay()
{
	USkeletalMeshComponent* Anchor = BodyTarget.Get();
	if (!Anchor) return;

	const FTransform HeadW = Anchor->GetSocketTransform(TEXT("head"), RTS_World);

	AActor* Owner = FaceTarget.IsValid() ? FaceTarget->GetOwner() : nullptr;
	if (!Owner) return;

	TArray<UGroomComponent*> Grooms;
	Owner->GetComponents<UGroomComponent>(Grooms);

	int32 Attached = 0;
	for (UGroomComponent* G : Grooms)
	{
		if (!G) continue;
		G->SetUsingAbsoluteLocation(false);
		G->SetUsingAbsoluteRotation(false);
		G->SetUsingAbsoluteScale(false);
		/* KeepWorld：以当前世界变换（=待机头部姿态，贴合正确）为基准
		 * 挂到 head 骨骼，引擎此后每帧维护相对变换。 */
		G->AttachToComponent(Anchor, FAttachmentTransformRules::KeepWorldTransform, TEXT("head"));
		UE_LOG(LogTemp, Log, TEXT("[GuideDriver] Groom[%s] 已挂 head：relLoc=%s relRot=%s"),
			*G->GetFName().ToString(),
			*G->GetRelativeLocation().ToText().ToString(),
			*G->GetRelativeRotation().ToString());
		++Attached;
	}

	if (Attached > 0)
	{
		bGroomRelayReady = true;
		UE_LOG(LogTemp, Log, TEXT("[GuideDriver] 毛发跟随中继已建立：%d 个 groom 挂到 Body head 骨骼 socket（head world=%s）"),
			Attached, *HeadW.GetTranslation().ToText().ToString());
	}
}

/* 骨骼 socket 挂载后引擎自动跟随；此函数仅保留低频诊断 */
void UGuideDriverSubsystem::TickGroomHeadRelay()
{
	USkeletalMeshComponent* Anchor = BodyTarget.Get();
	if (!Anchor) return;

	const FTransform HeadW = Anchor->GetSocketTransform(TEXT("head"), RTS_World);

	/* 诊断（临时）：每 60 帧打印 head 与各 groom 世界位置 */
	if (++RelayDiagCounter >= 60)
	{
		RelayDiagCounter = 0;
		FString GroomDbg;
		for (const FGroomHeadRelay& R : GroomRelays)
		{
			if (UGroomComponent* G = R.Groom.Get())
			{
				GroomDbg += FString::Printf(TEXT(" %s@%s"),
					*G->GetFName().ToString(),
					*G->GetComponentTransform().GetTranslation().ToText().ToString());
			}
		}
		UE_LOG(LogTemp, Log, TEXT("[GuideDriver][中继] head=(%s)%s"),
			*HeadW.GetTranslation().ToText().ToString(), *GroomDbg);
	}
}

void UGuideDriverSubsystem::DumpSceneDiag()
{
	UWorld* W = GetGameInstance() ? GetGameInstance()->GetWorld() : nullptr;
	if (!W) return;

	/* 正式修复：GameMode 自动生成的 DefaultPawn 自带引擎调试球体网格
	 *（/Engine/EngineMeshes/Sphere），出生在 PlayerStart（与角色同位），
	 * 在近距离相机下会糊满整个画面。-game 下隐藏全部 Pawn 上的
	 * 引擎内置调试网格（只动 /Engine/ 路径，不碰正式资产）。 */
	int32 HiddenPawns = 0;
	for (TActorIterator<APawn> It(W); It; ++It)
	{
		APawn* Pawn = *It;
		if (!Pawn) continue;
		TArray<UPrimitiveComponent*> Prims;
		Pawn->GetComponents<UPrimitiveComponent>(Prims);
		for (UPrimitiveComponent* P : Prims)
		{
			if (!P || !P->IsVisible()) continue;
			const UStaticMeshComponent* SMC = Cast<UStaticMeshComponent>(P);
			const UStaticMesh* SM = SMC ? SMC->GetStaticMesh() : nullptr;
			if (SM && SM->GetPathName().StartsWith(TEXT("/Engine/")))
			{
				P->SetVisibility(false, true);
				UE_LOG(LogTemp, Log, TEXT("[GuideDriver] 已隐藏 Pawn %s 的引擎调试网格 %s"),
					*Pawn->GetName(), *SM->GetPathName());
				++HiddenPawns;
			}
		}
	}
	if (HiddenPawns > 0)
		UE_LOG(LogTemp, Log, TEXT("[GuideDriver] 共隐藏 %d 个 Pawn 引擎调试网格"), HiddenPawns);

	UE_LOG(LogTemp, Log, TEXT("[GuideDriver][SceneDump] ===== 世界 %s 场景 dump（球体定位） ====="), *W->GetName());
	int32 ActorCount = 0;
	for (TActorIterator<AActor> It(W); It; ++It)
	{
		AActor* A = *It;
		if (!A) continue;
		++ActorCount;
		const FBox Box = A->GetComponentsBoundingBox(true);
		const FVector Ext = Box.IsValid ? Box.GetExtent() : FVector::ZeroVector;
		UE_LOG(LogTemp, Log, TEXT("[GuideDriver][SceneDump] 演员[%d] %s (%s) loc=%s 半尺寸=(%.0f,%.0f,%.0f) 隐藏=%d"),
			ActorCount, *A->GetName(), *A->GetClass()->GetName(),
			*A->GetActorLocation().ToCompactString(), Ext.X, Ext.Y, Ext.Z, A->IsHidden() ? 1 : 0);
		TArray<UPrimitiveComponent*> Prims;
		A->GetComponents<UPrimitiveComponent>(Prims);
		for (UPrimitiveComponent* P : Prims)
		{
			if (!P) continue;
			FString MeshPath = TEXT("-");
			if (const UStaticMeshComponent* SMC = Cast<UStaticMeshComponent>(P))
			{
				if (const UStaticMesh* SM = SMC->GetStaticMesh()) MeshPath = SM->GetPathName();
			}
			UE_LOG(LogTemp, Log, TEXT("[GuideDriver][SceneDump]   组件 %s (%s) 网格=%s 包围球R=%.0f 可见=%d 中心=%s"),
				*P->GetFName().ToString(), *P->GetClass()->GetName(), *MeshPath,
				P->Bounds.SphereRadius, P->IsVisible() ? 1 : 0,
				*P->Bounds.Origin.ToCompactString());
		}
	}
	UE_LOG(LogTemp, Log, TEXT("[GuideDriver][SceneDump] ===== dump 结束，共 %d 个演员 ====="), ActorCount);
}

/* ============================ 连接 ============================ */

void UGuideDriverSubsystem::Connect(const FString& InUrl)
{
	if (Socket.IsValid() && Socket->IsConnected()) return;
	bManualDisconnect = false;
	Url = InUrl;

	/* 注意：这里**不传子协议**。网关是自研的最小 RFC6455 实现，
	 * 只在请求里带上 Sec-WebSocket-Protocol 而服务端不回显时，
	 * 严格实现会判定握手失败。省略即最兼容。 */
	Socket = FWebSocketsModule::Get().CreateWebSocket(Url);

	/* 全部用 AddWeakLambda：Subsystem 被回收时自动解绑，避免悬垂 this */
	Socket->OnConnected().AddWeakLambda(this, [this]() {
		UE_LOG(LogTemp, Log, TEXT("[GuideDriver] 已连接指令网关 %s"), *Url);
		if (UWorld* W = GetGameInstance() ? GetGameInstance()->GetWorld() : nullptr)
			W->GetTimerManager().ClearTimer(ConnectRetryHandle);
		OnLinkState.Broadcast(TEXT("connected"));
		if (bHandshakeOnConnect) SendHello();
	});
	Socket->OnConnectionError().AddWeakLambda(this, [this](const FString& Error) {
		UE_LOG(LogTemp, Warning, TEXT("[GuideDriver] 连接失败：%s（5 秒后自动重试）"), *Error);
		OnLinkState.Broadcast(TEXT("error"));
		ScheduleReconnect();
	});
	Socket->OnClosed().AddWeakLambda(this, [this](int32 Code, const FString& Reason, bool bWasClean) {
		UE_LOG(LogTemp, Log, TEXT("[GuideDriver] 连接关闭 code=%d clean=%d %s"), Code, bWasClean, *Reason);
		OnLinkState.Broadcast(TEXT("closed"));
		if (!bManualDisconnect)
			ScheduleReconnect();
	});
	Socket->OnMessage().AddUObject(this, &UGuideDriverSubsystem::HandleMessage);
	Socket->Connect();
}

void UGuideDriverSubsystem::ScheduleReconnect()
{
	UWorld* World = GetGameInstance() ? GetGameInstance()->GetWorld() : nullptr;
	if (!World) return;
	World->GetTimerManager().SetTimer(
		ConnectRetryHandle, FTimerDelegate::CreateWeakLambda(this, [this]()
		{
			if (bManualDisconnect || IsLinked() || Url.IsEmpty()) return;
			UE_LOG(LogTemp, Log, TEXT("[GuideDriver] 重连指令网关 %s …"), *Url);
			Socket.Reset();
			Connect(Url);
		}), 5.0f, false);
}

void UGuideDriverSubsystem::Disconnect()
{
	bManualDisconnect = true;
	if (Socket.IsValid())
	{
		if (Socket->IsConnected()) Socket->Close();
		Socket.Reset();
	}
	StopSpeakClock();
	SeqGate.reset();
	SpeechGate.reset();
	VisemeTimeline.set({});
	BaseExpression.clear();
	SmoothedExpr.clear();
	CurrentFace.clear();
	LipSmoother.reset();
	ExprSmoother.reset();
	ReportedMissing.Reset();
}

bool UGuideDriverSubsystem::IsLinked() const
{
	return Socket.IsValid() && Socket->IsConnected();
}

void UGuideDriverSubsystem::SendText(const FString& Text)
{
	if (Socket.IsValid() && Socket->IsConnected()) Socket->Send(Text);
}

void UGuideDriverSubsystem::SendHello()
{
	const FString Msg = FString::Printf(
		TEXT("{\"v\":1,\"proto\":\"guide-driver\",\"type\":\"control\",\"id\":\"ue-hello-%lld\",")
		TEXT("\"ts\":0,\"seq\":0,\"payload\":{\"action\":\"hello\",\"renderer\":\"ue-metahuman\"}}"),
		FDateTime::UtcNow().GetTicks());
	SendText(Msg);
}

/* 回执：与网关 mockAck 的信封一致 */
void UGuideDriverSubsystem::SendAck(const FString& CmdId, const TCHAR* Key, const TCHAR* Value)
{
	const FString Payload = FString::Printf(TEXT("{\"%s\":\"%s\"}"), Key, Value);
	SendAckPayload(CmdId, Payload);
}

void UGuideDriverSubsystem::SendAckPayload(const FString& CmdId, const FString& PayloadJson)
{
	const FString Msg = FString::Printf(
		TEXT("{\"v\":1,\"proto\":\"guide-driver\",\"type\":\"ack\",\"id\":\"%s\",")
		TEXT("\"ts\":0,\"seq\":0,\"payload\":%s}"),
		*CmdId.Replace(TEXT("\""), TEXT("")), *PayloadJson);
	SendText(Msg);
}

/* ============================ 收指令 ============================ */

void UGuideDriverSubsystem::HandleMessage(const FString& Message)
{
	std::string Err;
	const JsonValue Root = json_parse(GuideConv::ToUtf8(Message), &Err);
	if (!Err.empty())
	{
		UE_LOG(LogTemp, Warning, TEXT("[GuideDriver] 非 JSON 消息，忽略：%s"),
			*GuideConv::FromUtf8(Err));
		return;
	}
	if (!Dispatch(Root))
	{
		UE_LOG(LogTemp, Warning, TEXT("[GuideDriver] 指令被拒绝：%s"), *Message.Left(120));
	}
}

bool UGuideDriverSubsystem::Dispatch(const JsonValue& Msg)
{
	/* 永不回执 ack：对端对无效消息也会回 error-ack，若再回执将形成乒乓死循环。
	 * 该检查必须在 validate 之前 —— "unknown type: ack" 正是校验失败消息。 */
	if (const JsonValue* TypeVal = Msg.find("type"))
	{
		if (GuideConv::FromUtf8(TypeVal->as_string()) == TEXT("ack")) return true;
	}

	const Verdict V = validate(Msg);
	const FString CmdId = Msg.find("id")
		? GuideConv::FromUtf8(Msg.find("id")->as_string()) : FString();

	if (!V.ok)
	{
		/* 校验失败 → error 回执（网关把它计入错误统计） */
		const FString ErrJson = FString::Printf(
			TEXT("{\"error\":\"%s\"}"),
			*GuideConv::FromUtf8(V.error).Replace(TEXT("\""), TEXT("'")));
		SendAckPayload(CmdId, ErrJson);
		return false;
	}

	const JsonValue* Payload = Msg.find("payload");
	if (!Payload || !Payload->is_object()) return true;   /* validate 已挡，双保险 */

	const FString Type = GuideConv::FromUtf8(Msg.find("type")->as_string());

	/* 乱序与去重：seq=0 表示未参与排序、恒执行；正数 seq 严格递增。
	 * id 幂等去重在网关/浏览器侧已完成，UE 只按 seq 防过期。 */
	const JsonValue* SeqVal = Msg.find("seq");
	if (SeqVal && SeqVal->is_number() && SeqVal->as_int64() > 0 && Type != TEXT("control"))
	{
		if (!SeqGate.accept(SeqVal->as_int64())) return true;
	}

	if (Type == TEXT("control"))
	{
		const JsonValue* ActionVal = Payload->find("action");
		const FString Action = GuideConv::FromUtf8(
			ActionVal ? ActionVal->as_string() : std::string());
		if (Action == TEXT("hello"))
		{
			/* 握手：告知能力集（与协议表一致） */
			FString Visemes, Gestures;
			for (const char* K : kVisemes)
			{
				if (!Visemes.IsEmpty()) Visemes += TEXT(",");
				Visemes += FString(TEXT("\"")) + GuideConv::FromUtf8(K) + TEXT("\"");
			}
			for (const GestureDef& G : kGestures)
			{
				if (!Gestures.IsEmpty()) Gestures += TEXT(",");
				Gestures += FString(TEXT("\"")) + GuideConv::FromUtf8(G.name) + TEXT("\"");
			}
			const FString Cap = FString::Printf(
				TEXT("{\"action\":\"hello\",\"renderer\":\"ue-metahuman\",")
				TEXT("\"capabilities\":{\"lipSync\":\"arkit\",\"visemes\":[%s],\"gestures\":[%s]}}"),
				*Visemes, *Gestures);
			SendAckPayload(CmdId, Cap);
		}
		else if (Action == TEXT("interrupt"))
		{
			const bool bWasSpeaking = SpeechGate.is_speaking();
			const JsonValue* ReasonVal = Payload->find("reason");
			SpeechGate.interrupt(ReasonVal ? ReasonVal->as_string() : std::string("user"));
			StopSpeakClock();
			LipSmoother.relax(CurrentFace);
			ExprSmoother.relax(SmoothedExpr);
			BaseExpression.clear();
			ClearBodyGesture();
			ClearGaze();
			if (bWasSpeaking) SendAckPayload(CmdId, TEXT("{\"state\":\"done\",\"interrupted\":true}"));
		}
		else if (Action == TEXT("standby") || Action == TEXT("reset"))
		{
			BaseExpression.clear();
			ClearBodyGesture();
			ClearGaze();
		}
		OnControl.Broadcast(Action);
		return true;
	}

	if (Type == TEXT("mood"))
	{
		const JsonValue* NameVal = Payload->find("name");
		const FString Name = GuideConv::FromUtf8(
			NameVal ? NameVal->as_string() : std::string());
		const JsonValue* IntVal = Payload->find("intensity");
		const float Intensity = IntVal ? static_cast<float>(IntVal->as_number(1.0)) : 1.0f;
		/* mood → ARKit 表情预设，作为基础表情（口型叠在其上） */
		BaseExpression.clear();
		for (const CurveWeight& W : mood_arkit(GuideConv::ToUtf8(Name)))
			BaseExpression[W.curve] = W.weight * Intensity;
		OnMood.Broadcast(Name, Intensity);
		return true;
	}

	if (Type == TEXT("expression"))
	{
		const JsonValue* NameVal = Payload->find("name");
		const FString Name = GuideConv::FromUtf8(
			NameVal ? NameVal->as_string() : std::string());
		const JsonValue* IntVal = Payload->find("intensity");
		const float Intensity = IntVal ? static_cast<float>(IntVal->as_number(1.0)) : 1.0f;
		BaseExpression.clear();
		for (const CurveWeight& W : arkit_expression(GuideConv::ToUtf8(Name)))
			BaseExpression[W.curve] = W.weight * Intensity;
		return true;
	}

	if (Type == TEXT("gesture"))
	{
		const JsonValue* NameVal = Payload->find("name");
		const GestureDef* G = NameVal
			? find_gesture(NameVal->as_string()) : nullptr;
		if (!G) return true;  /* validate 已拦截，双保险 */
		const JsonValue* DurVal = Payload->find("duration");
		const int32 Dur = DurVal ? DurVal->as_int(G->duration_ms) : G->duration_ms;
		const JsonValue* InVal = Payload->find("blendIn");
		const JsonValue* OutVal = Payload->find("blendOut");
		const int32 BlendIn = InVal ? InVal->as_int(GestureBlendInMs) : GestureBlendInMs;
		const int32 BlendOut = OutVal ? OutVal->as_int(GestureBlendOutMs) : GestureBlendOutMs;

		OnGesture.Broadcast(GuideConv::FromUtf8(G->name), GuideConv::FromUtf8(G->anim_seq), Dur, BlendIn);

		/* 蓝图之外的第二条路：插件自带的程序化手势（工程里没有动作资源，
		 * 见 UGuideBodyAnimInstance 注释）。未实现的动作静默忽略。 */
		TriggerBodyGesture(GuideConv::FromUtf8(G->name), Dur, BlendIn, BlendOut);
		return true;
	}

	if (Type == TEXT("gaze"))
	{
		const JsonValue* XVal = Payload->find("x");
		const JsonValue* YVal = Payload->find("y");
		const float X = static_cast<float>(XVal ? XVal->as_number() : 0.0);
		const float Y = static_cast<float>(YVal ? YVal->as_number() : 0.0);
		const JsonValue* TurnVal = Payload->find("headTurn");
		const float Turn = TurnVal ? static_cast<float>(TurnVal->as_number()) : 0.0f;
		OnGaze.Broadcast(X, Y, Turn);

		/* 蓝图之外的第二条路：插件自带的视线驱动
		 *（眼球走 RigLogic 曲线，头颈走身体 AnimInstance，见各自的注释） */
		ApplyGaze(X, Y, Turn);
		return true;
	}

	/* 调试指令：运行时按组件名切换可见性（定位 groom/网格归属问题用）。
	 * {"type":"debug","payload":{"action":"setComponentVisible","name":"Fuzz","visible":0}} */
	if (Type == TEXT("debug"))
	{
		const JsonValue* ActVal = Payload->find("action");
		const FString Act = GuideConv::FromUtf8(
			ActVal ? ActVal->as_string() : std::string());
		if (Act == TEXT("setComponentVisible"))
		{
			const JsonValue* NVal = Payload->find("name");
			const JsonValue* VVal = Payload->find("visible");
			const FString Name = GuideConv::FromUtf8(
				NVal ? NVal->as_string() : std::string());
			const bool bVis = VVal ? (VVal->as_int(1) != 0) : true;
			AActor* Owner = BodyTarget.IsValid() ? BodyTarget->GetOwner() : nullptr;
			if (!Owner && FaceTarget.IsValid()) Owner = FaceTarget->GetOwner();
			if (!Owner || Name.IsEmpty()) return true;
			TInlineComponentArray<UActorComponent*> Comps(Owner);
			int32 Hit = 0;
			for (UActorComponent* C : Comps)
			{
				if (C && C->GetFName() == FName(*Name))
				{
					if (UPrimitiveComponent* P = Cast<UPrimitiveComponent>(C))
					{
						P->SetVisibility(bVis, true);
						++Hit;
					}
				}
			}
			UE_LOG(LogTemp, Log, TEXT("[GuideDriver][Debug] setComponentVisible %s = %d（命中 %d 个组件）"),
				*Name, bVis ? 1 : 0, Hit);
		}
		else if (Act == TEXT("setComponentRelative"))
		{
			/* 按组件名设置相对变换（groom 贴合微调用）：
			 * {"action":"setComponentRelative","name":"Hair","loc":[x,y,z],"rot":[p,yaw,r],"scale":[s,s,s]}
			 * 未提供的字段保持不变。 */
			const JsonValue* NVal = Payload->find("name");
			const FString Name = GuideConv::FromUtf8(
				NVal ? NVal->as_string() : std::string());
			AActor* Owner = BodyTarget.IsValid() ? BodyTarget->GetOwner() : nullptr;
			if (!Owner && FaceTarget.IsValid()) Owner = FaceTarget->GetOwner();
			if (!Owner || Name.IsEmpty()) return true;
			TInlineComponentArray<UActorComponent*> Comps(Owner);
			auto ReadVec = [&](const char* Key, bool& bFound) -> FVector {
				bFound = false;
				const JsonValue* A = Payload->find(Key);
				if (A && A->is_array() && A->arr.size() >= 3)
				{
					bFound = true;
					return FVector(
						static_cast<float>(A->arr[0].as_number()),
						static_cast<float>(A->arr[1].as_number()),
						static_cast<float>(A->arr[2].as_number()));
				}
				return FVector::ZeroVector;
			};
			int32 Hit = 0;
			for (UActorComponent* C : Comps)
			{
				if (C && C->GetFName() == FName(*Name))
				{
					if (USceneComponent* S = Cast<USceneComponent>(C))
					{
					bool bHas = false;
					/* add:true → 增量模式（在当前相对值上叠加，避免覆盖丢失原值） */
					const JsonValue* AddV = Payload->find("add");
					const bool bAdd = AddV && (AddV->as_int(0) != 0);
					const FVector L = ReadVec("loc", bHas);
					if (bHas) S->SetRelativeLocation(bAdd ? S->GetRelativeLocation() + L : L);
					const FVector R = ReadVec("rot", bHas);
					if (bHas)
					{
						const FRotator Cur = S->GetRelativeRotation();
						S->SetRelativeRotation(bAdd ? FRotator(Cur.Pitch + R.X, Cur.Yaw + R.Y, Cur.Roll + R.Z) : FRotator(R.X, R.Y, R.Z));
					}
					const FVector Sc = ReadVec("scale", bHas);
					if (bHas) S->SetRelativeScale3D(Sc);
						const FTransform T = S->GetRelativeTransform();
						UE_LOG(LogTemp, Log, TEXT("[GuideDriver][Debug] setComponentRelative %s -> loc=%s rot=%s scale=%s"),
							*Name, *T.GetLocation().ToString(), *T.GetRotation().Rotator().ToString(), *T.GetScale3D().ToString());
						++Hit;
					}
				}
			}
			if (Hit == 0)
			{
				UE_LOG(LogTemp, Warning, TEXT("[GuideDriver][Debug] setComponentRelative %s 未命中任何组件"), *Name);
			}
		}
		return true;
	}

	if (Type == TEXT("speak"))
	{
		const JsonValue* StateVal = Payload->find("state");
		const FString State = GuideConv::FromUtf8(
			StateVal ? StateVal->as_string() : std::string());
		const JsonValue* TextVal = Payload->find("text");
		const FString Text = TextVal
			? GuideConv::FromUtf8(TextVal->as_string()) : FString();
		const JsonValue* SidVal = Payload->find("sid");
		const FString Sid = (SidVal && SidVal->is_string())
			? GuideConv::FromUtf8(SidVal->as_string()) : CmdId;

		const JsonValue* DurVal = Payload->find("duration");
		const SpeechGate::SpeakOutcome O = SpeechGate.on_speak(
			GuideConv::ToUtf8(State),
			GuideConv::ToUtf8(Sid),
			GuideConv::ToUtf8(Text),
			DurVal ? DurVal->as_int(0) : 0);

		if (O.event == SpeechGate::Event::Ignored) return true;

		if (State == TEXT("start"))
		{
			/* 解析音素时间轴（未知音素跳过，不崩） */
			std::vector<VisemeSpan> Spans;
			const JsonValue* Vs = Payload->find("visemes");
			if (Vs && Vs->is_array())
			{
				for (const JsonValue& Item : Vs->arr)
				{
					if (!Item.is_object()) continue;
					const JsonValue* P = Item.find("p");
					const JsonValue* T0 = Item.find("t0");
					const JsonValue* T1 = Item.find("t1");
					if (!P || !P->is_string() || !is_valid_viseme(P->str)) continue;
					VisemeSpan S;
					S.viseme = P->str;
					S.t0 = T0 ? T0->as_int64() : 0;
					S.t1 = T1 ? T1->as_int64() : S.t0;
					Spans.push_back(S);
				}
			}
			VisemeTimeline.set(Spans);
			SpeakDurationMs = O.duration_ms > 0
				? O.duration_ms : static_cast<int>(VisemeTimeline.end_ms());
			SpeakStartRealSec = FPlatformTime::Seconds();
			ActiveSpeakId = Sid;
			PendingSpeakAckId = CmdId;
			SendAck(CmdId, TEXT("state"), TEXT("playing"));
			StartSpeakClock();
			OnSpeakStart.Broadcast(Sid, Text);
		}
		else /* stop / pause */
		{
			StopSpeakClock();
			LipSmoother.relax(CurrentFace);
			if (!PendingSpeakAckId.IsEmpty())
			{
				SendAck(PendingSpeakAckId, TEXT("state"), TEXT("done"));
				PendingSpeakAckId.Reset();
			}
			OnSpeakEnd.Broadcast(ActiveSpeakId, Text);
		}
		return true;
	}

	return true;
}

/* ============================ 命名映射与自检 ============================ */

/* ============================ 自动别名（新版 MetaHuman 命名适配） ============================ */

FString UGuideDriverSubsystem::NormCurveName(const FString& RawName)
{
	FString S = RawName;

	/* 去网格前缀：取 "__" 之后（如 head_lod0_mesh__jaw_open → jaw_open） */
	if (const int32 Db = S.Find(TEXT("__")); Db != INDEX_NONE)
	{
		S = S.RightChop(Db + 2);
	}

	/* 小写 + 去下划线 */
	S.ToLowerInline();
	S.ReplaceInline(TEXT("_"), TEXT(""));
	return S;
}

const TMap<FString, FString>& UGuideDriverSubsystem::GetBuiltinSemanticAliases()
{
	/* 协议 ARKit 名 → 新版 MetaHuman 内部命名（UE 5.8 构建产物实测）。
	 * 逗号分隔 = 一名多目标（同一权重写入多个形态键）。
	 * 未列出的协议名走规范化精确匹配。 */
	static const TMap<FString, FString> Table = {
		{ TEXT("browInnerUp"),     TEXT("head_lod0_mesh__brow_raiseIn_L,head_lod0_mesh__brow_raiseIn_R") },
		{ TEXT("browOuterUp_L"),   TEXT("head_lod0_mesh__brow_raiseOuter_left") },
		{ TEXT("browOuterUp_R"),   TEXT("head_lod0_mesh__brow_raiseOuter_right") },
		{ TEXT("cheekPuff"),       TEXT("head_lod0_mesh__mouth_lipsBlow_L,head_lod0_mesh__mouth_lipsBlow_R") },
		{ TEXT("cheekSquint_L"),   TEXT("head_lod0_mesh__eye_cheekRaise_L") },
		{ TEXT("cheekSquint_R"),   TEXT("head_lod0_mesh__eye_cheekRaise_R") },
		{ TEXT("eyeSquint_L"),     TEXT("head_lod0_mesh__eye_squintInner_L") },
		{ TEXT("eyeSquint_R"),     TEXT("head_lod0_mesh__eye_squintInner_R") },
		{ TEXT("eyeWide_L"),       TEXT("head_lod0_mesh__eye_widen_L") },
		{ TEXT("eyeWide_R"),       TEXT("head_lod0_mesh__eye_widen_R") },
		{ TEXT("mouthClose"),      TEXT("head_lod0_mesh__mouth_lipsTighten_UL,head_lod0_mesh__mouth_lipsTighten_UR,head_lod0_mesh__mouth_lipsTighten_DL,head_lod0_mesh__mouth_lipsTighten_DR") },
		{ TEXT("mouthFrown_L"),    TEXT("head_lod0_mesh__mouth_cornerDepress_L") },
		{ TEXT("mouthFrown_R"),    TEXT("head_lod0_mesh__mouth_cornerDepress_R") },
		{ TEXT("mouthFunnel"),     TEXT("head_lod0_mesh__mouth_funnel_UL,head_lod0_mesh__mouth_funnel_UR,head_lod0_mesh__mouth_funnel_DL,head_lod0_mesh__mouth_funnel_DR") },
		{ TEXT("mouthLowerDown_L"), TEXT("head_lod0_mesh__mouth_lowerLipDepress_left") },
		{ TEXT("mouthLowerDown_R"), TEXT("head_lod0_mesh__mouth_lowerLipDepress_right") },
		{ TEXT("mouthPress_L"),    TEXT("head_lod0_mesh__mouth_lipsPress_L") },
		{ TEXT("mouthPress_R"),    TEXT("head_lod0_mesh__mouth_lipsPress_R") },
		{ TEXT("mouthPucker"),     TEXT("head_lod0_mesh__mouth_lipsPurse_UL,head_lod0_mesh__mouth_lipsPurse_UR,head_lod0_mesh__mouth_lipsPurse_DL,head_lod0_mesh__mouth_lipsPurse_DR") },
		{ TEXT("mouthRollLower"),  TEXT("head_lod0_mesh__mouth_lowerLipRollIn_L,head_lod0_mesh__mouth_lowerLipRollIn_R") },
		{ TEXT("mouthShrugLower"), TEXT("head_lod0_mesh__mouth_lowerLipTowardsTeeth_L,head_lod0_mesh__mouth_lowerLipTowardsTeeth_R") },
		{ TEXT("mouthShrugUpper"), TEXT("head_lod0_mesh__mouth_upperLipTowardsTeeth_L,head_lod0_mesh__mouth_upperLipTowardsTeeth_R") },
		{ TEXT("mouthSmile_L"),    TEXT("head_lod0_mesh__mouth_cornerPull_left") },
		{ TEXT("mouthSmile_R"),    TEXT("head_lod0_mesh__mouth_cornerPull_right") },
		{ TEXT("mouthUpperUp_L"),  TEXT("head_lod0_mesh__mouth_upperLipRaise_left") },
		{ TEXT("mouthUpperUp_R"),  TEXT("head_lod0_mesh__mouth_upperLipRaise_right") },
		{ TEXT("tongueOut"),       TEXT("teeth_lod0_mesh__tongue_bendDown_IN,teeth_lod0_mesh__tongue_bendUp_IN") }
	};
	return Table;
}

/* ================= ARKit → RigLogic 控制曲线（CTRL_expressions_*） =================
 * 实测（MetaHumanCharacter/Face/ARKit/PA_MetaHuman_ARKit_Mapping + DNA raw control 名）：
 *   控制曲线名 = "CTRL_expressions_" + 内部语义名，例：
 *     jawOpen        → CTRL_expressions_jawOpen
 *     mouthSmile_L   → CTRL_expressions_mouthCornerPullL
 *     browOuterUp_L  → CTRL_expressions_browRaiseOuterL
 * 一个协议名可写多条曲线（逗号分隔），如 mouthFunnel 要同时抬/降上下唇四角。
 * 未列出的协议名走后缀规则：CTRL_expressions_ + 原名（_L/_R → L/R）。 */
const TMap<FString, FString>& UGuideDriverSubsystem::GetBuiltinControlAliases()
{
	static const TMap<FString, FString> Table = {
		{ TEXT("jawOpen"),          TEXT("jawOpen") },
		{ TEXT("jawLeft"),          TEXT("jawLeft") },
		{ TEXT("jawRight"),         TEXT("jawRight") },
		{ TEXT("jawForward"),       TEXT("jawFwd") },
		{ TEXT("mouthClose"),       TEXT("mouthLipsTogetherUL,mouthLipsTogetherUR,mouthLipsTogetherDL,mouthLipsTogetherDR") },
		{ TEXT("mouthPress_L"),     TEXT("mouthLipsPressL") },
		{ TEXT("mouthPress_R"),     TEXT("mouthLipsPressR") },
		{ TEXT("mouthFunnel"),      TEXT("mouthFunnelUL,mouthFunnelUR,mouthFunnelDL,mouthFunnelDR") },
		{ TEXT("mouthPucker"),      TEXT("mouthLipsPurseUL,mouthLipsPurseUR,mouthLipsPurseDL,mouthLipsPurseDR") },
		{ TEXT("mouthSmile_L"),     TEXT("mouthCornerPullL") },
		{ TEXT("mouthSmile_R"),     TEXT("mouthCornerPullR") },
		{ TEXT("mouthFrown_L"),     TEXT("mouthCornerDepressL") },
		{ TEXT("mouthFrown_R"),     TEXT("mouthCornerDepressR") },
		{ TEXT("mouthDimple_L"),    TEXT("mouthDimpleL") },
		{ TEXT("mouthDimple_R"),    TEXT("mouthDimpleR") },
		{ TEXT("mouthStretch_L"),   TEXT("mouthStretchL") },
		{ TEXT("mouthStretch_R"),   TEXT("mouthStretchR") },
		{ TEXT("mouthRollLower"),   TEXT("mouthLowerLipRollInL,mouthLowerLipRollInR") },
		{ TEXT("mouthRollUpper"),   TEXT("mouthUpperLipRollInL,mouthUpperLipRollInR") },
		{ TEXT("mouthShrugLower"),  TEXT("mouthLowerLipTowardsTeethL,mouthLowerLipTowardsTeethR") },
		{ TEXT("mouthShrugUpper"),  TEXT("mouthUpperLipTowardsTeethL,mouthUpperLipTowardsTeethR") },
		{ TEXT("mouthLowerDown_L"), TEXT("mouthLowerLipDepressL") },
		{ TEXT("mouthLowerDown_R"), TEXT("mouthLowerLipDepressR") },
		{ TEXT("mouthUpperUp_L"),   TEXT("mouthUpperLipRaiseL") },
		{ TEXT("mouthUpperUp_R"),   TEXT("mouthUpperLipRaiseR") },
		{ TEXT("mouthLeft"),        TEXT("mouthLeft") },
		{ TEXT("mouthRight"),       TEXT("mouthRight") },
		{ TEXT("tongueOut"),        TEXT("tongueOut") },
		{ TEXT("cheekPuff"),        TEXT("mouthCheekBlowL,mouthCheekBlowR") },
		{ TEXT("cheekSquint_L"),    TEXT("eyeCheekRaiseL") },
		{ TEXT("cheekSquint_R"),    TEXT("eyeCheekRaiseR") },
		{ TEXT("browInnerUp"),      TEXT("browRaiseInL,browRaiseInR") },
		{ TEXT("browOuterUp_L"),    TEXT("browRaiseOuterL") },
		{ TEXT("browOuterUp_R"),    TEXT("browRaiseOuterR") },
		{ TEXT("browDown_L"),       TEXT("browDownL") },
		{ TEXT("browDown_R"),       TEXT("browDownR") },
		{ TEXT("eyeBlink_L"),       TEXT("eyeBlinkL") },
		{ TEXT("eyeBlink_R"),       TEXT("eyeBlinkR") },
		{ TEXT("eyeSquint_L"),      TEXT("eyeSquintInnerL") },
		{ TEXT("eyeSquint_R"),      TEXT("eyeSquintInnerR") },
		{ TEXT("eyeWide_L"),        TEXT("eyeWidenL") },
		{ TEXT("eyeWide_R"),        TEXT("eyeWidenR") },
		{ TEXT("eyeLookUp_L"),      TEXT("eyeLookUpL") },
		{ TEXT("eyeLookUp_R"),      TEXT("eyeLookUpR") },
		{ TEXT("eyeLookDown_L"),    TEXT("eyeLookDownL") },
		{ TEXT("eyeLookDown_R"),    TEXT("eyeLookDownR") },
		{ TEXT("eyeLookIn_L"),      TEXT("eyeLookRightL") },
		{ TEXT("eyeLookIn_R"),      TEXT("eyeLookLeftR") },
		{ TEXT("eyeLookOut_L"),     TEXT("eyeLookLeftL") },
		{ TEXT("eyeLookOut_R"),     TEXT("eyeLookRightR") },
		{ TEXT("noseSneer_L"),      TEXT("noseWrinkleL") },
		{ TEXT("noseSneer_R"),      TEXT("noseWrinkleR") }
	};
	return Table;
}

TArray<FString> UGuideDriverSubsystem::ResolveControlCurveTargets(const FString& ProtocolName) const
{
	TArray<FString> Out;

	/* 显式配置优先（自检报告里没命中的填这里；值可带或不带前缀） */
	if (const FString* Alias = CurveAliases.Find(ProtocolName))
	{
		if (!Alias->IsEmpty())
		{
			TArray<FString> Parts;
			Alias->ParseIntoArray(Parts, TEXT(","), true);
			for (FString& P : Parts)
			{
				P.TrimStartAndEndInline();
				if (P.IsEmpty()) continue;
				Out.Add(P.StartsWith(ControlCurvePrefix) ? P : ControlCurvePrefix + P);
			}
			if (Out.Num() > 0) return Out;
		}
	}

	/* 1) 内置语义表（值已含前缀，或为裸语义名） */
	if (const FString* Alias = GetBuiltinControlAliases().Find(ProtocolName))
	{
		TArray<FString> Parts;
		Alias->ParseIntoArray(Parts, TEXT(","), true);
		for (FString& P : Parts)
		{
			P.TrimStartAndEndInline();
			if (P.IsEmpty()) continue;
			Out.Add(P.StartsWith(ControlCurvePrefix) ? P : ControlCurvePrefix + P);
		}
		if (Out.Num() > 0) return Out;
	}

	/* 2) 后缀规则：mouthSmile_L → CTRL_expressions_mouthSmileL */
	{
		FString S = ProtocolName;
		if (S.EndsWith(TEXT("_L")))      S = S.LeftChop(2) + TEXT("L");
		else if (S.EndsWith(TEXT("_R"))) S = S.LeftChop(2) + TEXT("R");
		S.ReplaceInline(TEXT("_"), TEXT(""));
		Out.Add(ControlCurvePrefix + S);
	}
	return Out;
}

void UGuideDriverSubsystem::ApplyControlCurves(const guide::CurveMap& Curves)
{
	USkeletalMeshComponent* Mesh = FaceTarget.Get();
	if (!Mesh) return;

	/* 协议名 → 控制曲线名（多目标展开），同名取最大权重 */
	TMap<FName, float> Control;
	Control.Reserve(Curves.size() * 2);

	for (const auto& KV : Curves)
	{
		const FString Proto = GuideConv::FromUtf8(KV.first);
		const TArray<FString> Targets = ResolveControlCurveTargets(Proto);
		if (Targets.Num() == 0)
		{
			if (!ReportedNoControl.Contains(Proto))
			{
				ReportedNoControl.Add(Proto);
				UE_LOG(LogTemp, Warning, TEXT("[GuideDriver] 协议曲线 %s 无 RigLogic 控制曲线映射"), *Proto);
			}
			continue;
		}
		for (const FString& T : Targets)
		{
			const FName Name(*T);
			float& Slot = Control.FindOrAdd(Name);
			Slot = FMath::Max(Slot, KV.second);
		}
	}

	/* 1) 注入 pose 曲线：由 UGuideFaceAnimInstance 的原生求值写入 Output.Curve，
	 *    再经 PostProcess 的 LinkedInputPose 送进 RigLogic。 */
	if (UGuideFaceAnimInstance* GuideAnim = Cast<UGuideFaceAnimInstance>(Mesh->GetAnimInstance()))
	{
		GuideAnim->SetControlCurves(Control);
	}

	/* 2) 备份通道：写 PostProcess 实例（BP 端 GetCurveValue 可见，对 RigLogic 无害） */
	if (UAnimInstance* PP = Mesh->GetPostProcessInstance())
	{
		for (const TPair<FName, float>& KV : Control)
		{
			PP->OverrideCurveValue(KV.Key, KV.Value);
		}
	}

	if (ControlCurveLogBudget > 0)
	{
		--ControlCurveLogBudget;
		TArray<FString> Items;
		for (const TPair<FName, float>& KV : Control)
		{
			Items.Add(FString::Printf(TEXT("%s=%.2f"), *KV.Key.ToString(), KV.Value));
		}
		Items.Sort();
		UE_LOG(LogTemp, Log, TEXT("[GuideDriver][CtrlCurve] 下发 %d 条：%s"),
			Control.Num(), *FString::Join(Items, TEXT(", ")));
	}
}

void UGuideDriverSubsystem::BuildAssetNameIndex() const
{
	CachedAssetNames.Reset();
	NormIndex.Reset();
	ResolvedCache.Reset();

	const USkeletalMeshComponent* Mesh = FaceTarget.Get();
	if (!Mesh) return;

	TSet<FString> Seen;
	if (const USkeletalMesh* Asset = Mesh->GetSkeletalMeshAsset())
	{
		for (const TObjectPtr<UMorphTarget>& MT : Asset->GetMorphTargets())
		{
			if (MT && !Seen.Contains(MT->GetFName().ToString()))
			{
				Seen.Add(MT->GetFName().ToString());
			}
		}
	}
	if (UAnimInstance* Anim = Mesh->GetAnimInstance())
	{
		TArray<FName> Active;
		Anim->GetAllCurveNames(Active);
		for (const FName& N : Active)
		{
			if (!Seen.Contains(N.ToString()))
			{
				Seen.Add(N.ToString());
			}
		}
	}

	CachedAssetNames = Seen.Array();
	for (const FString& N : CachedAssetNames)
	{
		NormIndex.FindOrAdd(NormCurveName(N)).Add(N);
	}
}

TArray<FString> UGuideDriverSubsystem::ResolveCurveTargets(const FString& ProtocolName) const
{
	/* 0) 显式别名最高优先（支持逗号分隔多目标） */
	if (const FString* Alias = CurveAliases.Find(ProtocolName))
	{
		if (!Alias->IsEmpty())
		{
			TArray<FString> Out;
			Alias->ParseIntoArray(Out, TEXT(","), true);
			for (FString& S : Out) S.TrimStartAndEndInline();
			return Out;
		}
	}

	/* 1) 缓存 */
	if (const TArray<FString>* Hit = ResolvedCache.Find(ProtocolName))
	{
		return *Hit;
	}

	/* 2) 规范化精确匹配：协议原样 + Left/Right 变体 */
	TArray<FString> Variants;
	Variants.Add(NormCurveName(ProtocolName));
	if (ProtocolName.EndsWith(TEXT("_L")))
	{
		Variants.Add(NormCurveName(ProtocolName.LeftChop(2) + TEXT("left")));
	}
	else if (ProtocolName.EndsWith(TEXT("_R")))
	{
		Variants.Add(NormCurveName(ProtocolName.LeftChop(2) + TEXT("right")));
	}

	const TMap<FString, FString>& Semantic = GetBuiltinSemanticAliases();

	TArray<FString> Targets;
	for (const FString& V : Variants)
	{
		if (const TArray<FString>* Names = NormIndex.Find(V))
		{
			/* 取名字最短的一个（优先基底形态键，而非组合矫正项） */
			FString Best = (*Names)[0];
			for (const FString& N : *Names)
			{
				if (N.Len() < Best.Len()) Best = N;
			}
			Targets.Add(Best);
			break;
		}
	}

	/* 3) 内置语义表 */
	if (Targets.Num() == 0)
	{
		if (const FString* Sem = Semantic.Find(ProtocolName))
		{
			Sem->ParseIntoArray(Targets, TEXT(","), true);
			/* 只保留资产里真实存在的目标 */
			Targets.RemoveAll([this](const FString& N) { return !CachedAssetNames.Contains(N); });
		}
	}

	/* 4) 兜底：后缀规则（经典 ARKit 命名资产仍然直接命中） */
	if (Targets.Num() == 0)
	{
		Targets.Add(MapCurveName(ProtocolName));
	}

	ResolvedCache.Add(ProtocolName, Targets);
	return Targets;
}

FString UGuideDriverSubsystem::MapCurveName(const FString& ProtocolName) const
{
	/* 1) 显式别名优先（自检报告里匹配不上的，填这里即可） */
	if (const FString* Alias = CurveAliases.Find(ProtocolName))
	{
		if (!Alias->IsEmpty()) return *Alias;
	}

	/* 2) 后缀规则 */
	switch (CurveSuffix)
	{
		case EGuideCurveSuffix::Left_Right:
		{
			FString S = ProtocolName;
			S.ReplaceInline(TEXT("_L"), TEXT("Left"));
			S.ReplaceInline(TEXT("_R"), TEXT("Right"));
			return S;
		}
		case EGuideCurveSuffix::lower_l_r:
		{
			FString S = ProtocolName;
			S.ReplaceInline(TEXT("_L"), TEXT("_l"));
			S.ReplaceInline(TEXT("_R"), TEXT("_r"));
			return S;
		}
		case EGuideCurveSuffix::AsIs_L_R:
		default:
			return ProtocolName;
	}
}

TArray<FString> UGuideDriverSubsystem::CollectProtocolCurveNames()
{
	/* 协议会用到的 ARKit 名字 = 所有 viseme 的口型表 ∪ 所有 mood 的表情表 */
	TSet<FString> Unique;
	for (const char* V : kVisemes)
		for (const CurveWeight& W : viseme_arkit(V))
			Unique.Add(FString(UTF8_TO_TCHAR(W.curve)));
	for (const MoodDef& M : kMoods)
		for (const CurveWeight& W : mood_arkit(M.name))
			Unique.Add(FString(UTF8_TO_TCHAR(W.curve)));

	TArray<FString> Out = Unique.Array();
	Out.Sort();
	return Out;
}

void UGuideDriverSubsystem::DiagnoseFaceTarget()
{
	TArray<FString> Report;

	if (!FaceTarget.IsValid())
	{
		DiagnosticReport = TEXT("未注册面部目标。请先调用 RegisterFaceTarget(脸部 SkeletalMeshComponent)。");
		UE_LOG(LogTemp, Warning, TEXT("[GuideDriver] %s"), *DiagnosticReport);
		return;
	}

	USkeletalMeshComponent* Mesh = FaceTarget.Get();
	USkeletalMesh* Asset = Mesh->GetSkeletalMeshAsset();
	if (!Asset)
	{
		DiagnosticReport = TEXT("目标组件没有 SkeletalMesh 资产（可能还没设 Mesh）。");
		UE_LOG(LogTemp, Warning, TEXT("[GuideDriver] %s"), *DiagnosticReport);
		return;
	}

	/* 独立调用时确保索引就绪（RegisterFaceTarget 已建过则幂等重建） */
	BuildAssetNameIndex();

	/* 资产真实存在的形态键名 */
	TSet<FString> MorphNames;
	for (const TObjectPtr<UMorphTarget>& MT : Asset->GetMorphTargets())
	{
		if (MT) MorphNames.Add(MT->GetFName().ToString());
	}

	/* 动画实例当前活跃的曲线名 */
	TSet<FString> CurveNames;
	if (UAnimInstance* Anim = Mesh->GetAnimInstance())
	{
		TArray<FName> Active;
		Anim->GetAllCurveNames(Active);
		for (const FName& N : Active) CurveNames.Add(N.ToString());
	}

	/* 用当前映射规则，逐个协议名去资产里找 */
	const TArray<FString> ProtocolNames = CollectProtocolCurveNames();
	TArray<FString> Missing;
	int32 MatchedMorph = 0, MatchedCurve = 0;

	for (const FString& P : ProtocolNames)
	{
		const TArray<FString> Targets = ResolveCurveTargets(P);
		bool bInMorph = Targets.Num() > 0, bInCurve = Targets.Num() > 0;
		for (const FString& T : Targets)
		{
			if (!MorphNames.Contains(T)) bInMorph = false;
			if (!CurveNames.Contains(T)) bInCurve = false;
		}
		if (Targets.Num() == 0) { bInMorph = bInCurve = false; }
		if (bInMorph) ++MatchedMorph;
		if (bInCurve) ++MatchedCurve;
		if (!bInMorph && !bInCurve) Missing.Add(P + TEXT(" → ") + (Targets.Num() ? FString::Join(Targets, TEXT(",")) : TEXT("（无映射）")));
	}

	LastDiagnoseMatched = FMath::Max(MatchedMorph, MatchedCurve);
	LastDiagnoseTotal = ProtocolNames.Num();

	Report.Add(FString::Printf(TEXT("资产：%s（%s）"), *Asset->GetName(), *Mesh->GetName()));
	Report.Add(FString::Printf(TEXT("映射规则：%s"), *UEnum::GetDisplayValueAsText(CurveSuffix).ToString()));
	Report.Add(FString::Printf(TEXT("资产形态键 %d 个；动画曲线 %d 条"), MorphNames.Num(), CurveNames.Num()));
	Report.Add(FString::Printf(TEXT("协议需要 %d 个 ARKit 名字"), ProtocolNames.Num()));
	Report.Add(FString::Printf(TEXT("按形态键命中 %d / %d；按动画曲线命中 %d / %d"),
		MatchedMorph, ProtocolNames.Num(), MatchedCurve, ProtocolNames.Num()));

	/* 给出明确建议，省掉一次试错 */
	if (MatchedMorph >= ProtocolNames.Num())
		Report.Add(TEXT("建议：DriveTarget = MorphTargets（全部命中）"));
	else if (MatchedCurve >= ProtocolNames.Num())
		Report.Add(TEXT("建议：DriveTarget = AnimCurves（全部命中）"));
	else if (MatchedMorph >= MatchedCurve && MatchedMorph > 0)
		Report.Add(TEXT("建议：DriveTarget = MorphTargets，未命中项用 CurveAliases 补"));
	else if (MatchedCurve > 0)
		Report.Add(TEXT("建议：DriveTarget = AnimCurves，未命中项用 CurveAliases 补"));
	else
		Report.Add(TEXT("建议：两条通道都没命中 —— 该资产的面部命名与 ARKit 不同，请把下面的实际名字填进 CurveAliases"));

	if (Missing.Num() > 0)
	{
		Report.Add(FString::Printf(TEXT("未命中（%d）：%s"), Missing.Num(),
			*FString::Join(Missing, TEXT(", "))));
	}
	if (MorphNames.Num() > 0)
	{
		TArray<FString> Sorted = MorphNames.Array();
		Sorted.Sort();
		Report.Add(FString::Printf(TEXT("资产形态键样例：%s"),
			*FString::Join(Sorted.FilterByPredicate([](const FString& S) {
				return S.Contains(TEXT("jaw")) || S.Contains(TEXT("mouth")) || S.Contains(TEXT("brow"))
					|| S.Contains(TEXT("eye")) || S.Contains(TEXT("Smile")) || S.Contains(TEXT("Open"));
			}), TEXT(", "))));
	}
	if (CurveNames.Num() > 0)
	{
		TArray<FString> SortedC = CurveNames.Array();
		SortedC.Sort();
		const int32 SampleCount = FMath::Min(60, SortedC.Num());
		Report.Add(FString::Printf(TEXT("动画曲线样例（前 %d）：%s"), SampleCount,
			*FString::Join(TArray<FString>(SortedC.GetData(), SampleCount), TEXT(", "))));
	}

	DiagnosticReport = FString::Join(Report, TEXT("\n"));
	UE_LOG(LogTemp, Log, TEXT("[GuideDriver] 面部自检\n%s"), *DiagnosticReport);
}

void UGuideDriverSubsystem::RegisterFaceTarget(USkeletalMeshComponent* FaceMesh)
{
	FaceTarget = FaceMesh;
	ReportedMissing.Reset();
	CachedAssetNames.Reset();
	NormIndex.Reset();
	ResolvedCache.Reset();
	if (bAutoDiagnoseOnRegister && FaceMesh)
	{
		/* 注册即自检：日志里立刻能看到匹配率，不用等到说话才发现写不进去 */
		BuildAssetNameIndex();
		DiagnoseFaceTarget();
	}

	/* 接管脸部 AnimClass：原生产出 pose + RigLogic 控制曲线。
	 * 默认的脸部 ABP 是 CopyPoseFromMesh 直通，不产生控制曲线，
	 * 因此整个链路里没有任何东西在驱动 RigLogic（脸永远中性）。 */
	if (bInjectRigLogicCurves && bTakeOverFaceAnimClass && FaceMesh)
	{
		if (!FaceMesh->GetAnimInstance() || !FaceMesh->GetAnimInstance()->IsA<UGuideFaceAnimInstance>())
		{
			FaceMesh->SetAnimInstanceClass(UGuideFaceAnimInstance::StaticClass());
			UE_LOG(LogTemp, Log, TEXT("[GuideDriver] 脸部 AnimClass 已接管为 UGuideFaceAnimInstance（RigLogic 控制曲线注入）"));
		}
		/* 若 Body 已先注册（反序兜底），立刻注入姿势源；正常顺序由
		 * RegisterBodyTarget 注入。 */
		if (UGuideFaceAnimInstance* FaceAnim = Cast<UGuideFaceAnimInstance>(FaceMesh->GetAnimInstance()))
		{
			if (BodyTarget.IsValid())
			{
				FaceAnim->SetPoseSource(BodyTarget);
			}
		}
	}

	if (ControlCurveLogFrames > 0)
	{
		ControlCurveLogBudget = ControlCurveLogFrames;
	}

	/* 面部时钟常驻：mood/expression 不经过 speak，也要靠此时钟才能写进
	 * 脸部；且 RigLogic 每帧求值会覆盖外部写入，必须持续驱动才能保持表情。 */
	StartSpeakClock();
}

void UGuideDriverSubsystem::UnregisterFaceTarget()
{
	FaceTarget = nullptr;
	ReportedMissing.Reset();
}

/* ============================ 身体动作（语义手势） ============================
 * 与面部同构：接管身体网格的 AnimClass 为原生 UGuideBodyAnimInstance，
 * 由它"基础待机 + 程序化手势"地自绘姿态。之所以不播 Montage：
 * 工程与引擎里都没有这十个语义动作的动画资源（详见该类头文件注释）。
 * 将来美术补齐 AS_*.uasset 后，把 BodyIdleAnimation 指向待机资源即可，
 * 手势层仍可按需替换为"有资源播资源、无资源走程序化"。 */
void UGuideDriverSubsystem::RegisterBodyTarget(USkeletalMeshComponent* BodyMesh)
{
	BodyTarget = BodyMesh;
	if (!BodyMesh) return;

	/* 把 Body 注入为脸部姿势源：脸的主实例 Evaluate 按同名骨骼拷贝 Body
	 * 姿势，groom binding 才能跟随头部运动（原 ABP_CopyPoseFromMesh 职责）。
	 * 此处调用时 Face 可能尚未接管（注册顺序先脸后身体），
	 * RegisterFaceTarget 末尾也会补一次。 */
	if (UGuideFaceAnimInstance* FaceAnim = Cast<UGuideFaceAnimInstance>(
		FaceTarget.IsValid() ? FaceTarget->GetAnimInstance() : nullptr))
	{
		FaceAnim->SetPoseSource(BodyMesh);
		UE_LOG(LogTemp, Log, TEXT("[GuideDriver] 脸部姿势源已设为 %s（groom 跟随修复）"), *BodyMesh->GetFName().ToString());
	}

	if (!bEnableBodyGestures) return;

	if (bTakeOverBodyAnimClass)
	{
		UAnimInstance* Prev = BodyMesh->GetAnimInstance();
		if (!Prev || !Prev->IsA<UGuideBodyAnimInstance>())
		{
			UE_LOG(LogTemp, Log, TEXT("[GuideDriver] 身体原 AnimClass = %s"),
				Prev ? *Prev->GetClass()->GetName() : TEXT("(无)"));
			BodyMesh->SetAnimInstanceClass(UGuideBodyAnimInstance::StaticClass());
			UE_LOG(LogTemp, Log, TEXT("[GuideDriver] 身体 AnimClass 已接管为 UGuideBodyAnimInstance（语义手势驱动）"));
		}
	}

	/* 待机动画：未显式配置时用引擎自带 MetaHuman 站立待机
	 *（与 metahuman_base_skel 同源，无需重定向）。 */
	if (UGuideBodyAnimInstance* Anim = Cast<UGuideBodyAnimInstance>(BodyMesh->GetAnimInstance()))
	{
		if (BodyIdleAnimation.IsValid())
		{
			Anim->IdleAnimationPath = BodyIdleAnimation;
		}
		UE_LOG(LogTemp, Log, TEXT("[GuideDriver] 身体动作就绪：待机动画 = %s"),
			*Anim->IdleAnimationPath.ToString());
	}
}

void UGuideDriverSubsystem::UnregisterBodyTarget()
{
	BodyTarget = nullptr;
}

void UGuideDriverSubsystem::TriggerBodyGesture(const FString& GestureName, int32 DurationMs,
	int32 BlendInMs, int32 BlendOutMs)
{
	if (!bEnableBodyGestures) return;

	USkeletalMeshComponent* Body = BodyTarget.Get();
	if (!Body) return;

	UGuideBodyAnimInstance* Anim = Cast<UGuideBodyAnimInstance>(Body->GetAnimInstance());
	if (!Anim)
	{
		if (!ReportedNoGesture.Contains(TEXT("__no_anim__")))
		{
			ReportedNoGesture.Add(TEXT("__no_anim__"));
			UE_LOG(LogTemp, Warning,
				TEXT("[GuideDriver] 身体网格未挂 UGuideBodyAnimInstance，手势 '%s' 无法执行"
					 "（检查 bEnableBodyGestures / bTakeOverBodyAnimClass）"), *GestureName);
		}
		return;
	}

	Anim->TriggerGesture(GestureName,
		DurationMs / 1000.f, BlendInMs / 1000.f, BlendOutMs / 1000.f);
}

void UGuideDriverSubsystem::ClearBodyGesture()
{
	if (USkeletalMeshComponent* Body = BodyTarget.Get())
	{
		if (UGuideBodyAnimInstance* Anim = Cast<UGuideBodyAnimInstance>(Body->GetAnimInstance()))
		{
			Anim->ClearGesture();
		}
	}
}

/* ============================ 视线与头部朝向（协议 §4.5 gaze） ============================
 * 两条通道各司其职：
 *   眼球 —— ARKit eyeLookIn/Out/Up/Down 曲线，走已有的 RigLogic 控制曲线管线
 *           （CTRL_expressions_eyeLook*）到脸，不转骨骼，最贴合 MetaHuman 官方做法。
 *   头颈 —— 推给 UGuideBodyAnimInstance 的视线层（弹簧平滑 + 头/颈/脊椎分工），
 *           协议明确要求"做骨骼约束，不要生硬旋转"。
 * 左右眼方向相反：向角色右侧看 = 左眼 eyeLookIn_L + 右眼 eyeLookOut_R。 */
void UGuideDriverSubsystem::ApplyGaze(float X, float Y, float HeadTurnDeg)
{
	if (!bEnableGaze) return;

	X = FMath::Clamp(X, -1.f, 1.f);
	Y = FMath::Clamp(Y, -1.f, 1.f);
	HeadTurnDeg = FMath::Clamp(HeadTurnDeg, -30.f, 30.f);

	/* ---- 1) 眼球：归一化 x/y → eyeLook 曲线权重 ---- */
	const float Scale = FMath::Max(0.f, GazeEyeScale);
	const float Right = FMath::Max(0.f, X) * Scale;    /* +x = 向角色自己的右侧看 */
	const float Left = FMath::Max(0.f, -X) * Scale;
	const float Down = FMath::Max(0.f, Y) * Scale;     /* +y = 向下看 */
	const float Up = FMath::Max(0.f, -Y) * Scale;

	BaseGaze.clear();
	auto Put = [this](const char* Curve, float W)
	{
		if (W > 0.001f) BaseGaze[Curve] = FMath::Min(W, 1.f);
	};
	if (Right > 0.f)
	{
		Put("eyeLookIn_L", Right);    /* 左眼向鼻侧 = 视线向右 */
		Put("eyeLookOut_R", Right);   /* 右眼向颞侧 = 视线向右 */
	}
	if (Left > 0.f)
	{
		Put("eyeLookOut_L", Left);
		Put("eyeLookIn_R", Left);
	}
	if (Down > 0.f)
	{
		Put("eyeLookDown_L", Down);
		Put("eyeLookDown_R", Down);
	}
	if (Up > 0.f)
	{
		Put("eyeLookUp_L", Up);
		Put("eyeLookUp_R", Up);
	}

	/* ---- 2) 头颈：headTurn 缩放后推给身体 AnimInstance（内部弹簧平滑，不生硬） ---- */
	if (USkeletalMeshComponent* Body = BodyTarget.Get())
	{
		if (UGuideBodyAnimInstance* Anim = Cast<UGuideBodyAnimInstance>(Body->GetAnimInstance()))
		{
			Anim->SetGazeTarget(HeadTurnDeg * GazeHeadTurnScale, GazePitchDeg * Y);
		}
	}
}

void UGuideDriverSubsystem::ClearGaze()
{
	BaseGaze.clear();
	if (USkeletalMeshComponent* Body = BodyTarget.Get())
	{
		if (UGuideBodyAnimInstance* Anim = Cast<UGuideBodyAnimInstance>(Body->GetAnimInstance()))
		{
			Anim->ResetGaze();
		}
	}
}

/* ============================ 口型驱动 ============================ */

void UGuideDriverSubsystem::StartSpeakClock()
{
	UWorld* World = GetGameInstance() ? GetGameInstance()->GetWorld() : nullptr;
	if (!World) return;
	World->GetTimerManager().SetTimer(SpeakTimerHandle, this,
		&UGuideDriverSubsystem::TickSpeak, 1.0f / 60.0f, /*loop*/ true);
	bSpeakClockRunning = true;
	bSpeakingActive = true;
}

void UGuideDriverSubsystem::StopSpeakClock()
{
	/* 只结束「正在播报」状态，不停止面部时钟：
	 * mood/expression 的基础表情要靠此时钟持续写入，
	 * MetaHuman 的 RigLogic 每帧求值会覆盖一次外部 morph 写入，
	 * 停表 = 表情下一帧就被打回中性。 */
	bSpeakingActive = false;
}

void UGuideDriverSubsystem::ApplyFace(const guide::CurveMap& Curves)
{
	USkeletalMeshComponent* Mesh = FaceTarget.Get();
	if (!Mesh) return;

	UAnimInstance* Anim = Mesh->GetAnimInstance();
	const bool bUseMorph = (DriveTarget == EGuideDriveTarget::MorphTargets
		|| DriveTarget == EGuideDriveTarget::Both);
	const bool bUseCurve = (DriveTarget == EGuideDriveTarget::AnimCurves
		|| DriveTarget == EGuideDriveTarget::Both);

	for (const auto& KV : Curves)
	{
		const TArray<FString> Targets = ResolveCurveTargets(GuideConv::FromUtf8(KV.first));
		for (const FString& T : Targets)
		{
			const FName Name(*T);
			if (bUseMorph)
			{
				/* 优先写 AnimInstance：这样不会被动画图自身的求值覆盖 */
				if (Anim) Anim->SetMorphTarget(Name, KV.second);
				else Mesh->SetMorphTarget(Name, KV.second);
			}
			if (bUseCurve && Anim)
			{
				Anim->OverrideCurveValue(Name, KV.second);
			}
		}

		/* 名字不存在时只报一次，避免每帧刷屏；
		 * 首次出现即提示"跑一次 DiagnoseFaceTarget 看真实命名" */
		if (Targets.Num() == 0 && !ReportedMissing.Contains(FName(*GuideConv::FromUtf8(KV.first))))
		{
			ReportedMissing.Add(FName(*GuideConv::FromUtf8(KV.first)));
			UE_LOG(LogTemp, Verbose, TEXT("[GuideDriver] 协议曲线 %s 无映射目标"), *GuideConv::FromUtf8(KV.first));
		}
	}
}

void UGuideDriverSubsystem::TickSpeak()
{
	if (!FaceTarget.IsValid()) return;

	/* 毛发跟随：每秒巡检一次（层级修复；时钟 60Hz，60 步 ≈ 1s） */
	if (bFixGroomFollow && ++GroomFixTickCounter >= 60)
	{
		GroomFixTickCounter = 0;
		EnsureGroomsFollowFace();
	}
	/* 毛发跟随：每帧把 groom 世界变换对齐到 head 骨骼（30Hz） */
	if (bFixGroomFollow && bGroomRelayReady)
	{
		TickGroomHeadRelay();
	}

	/* 1) 基础表情与视线向各自目标趋近（mood/expression/gaze 设定） */
	ExprSmoother.step(BaseExpression, SmoothedExpr);
	GazeSmoother.step(BaseGaze, SmoothedGaze);

	/* 2) 口型采样（50ms 交叉淡化） */
	CurveMap Vis;
	if (bSpeakingActive)
	{
		const int64_t Elapsed = static_cast<int64_t>(
			(FPlatformTime::Seconds() - SpeakStartRealSec) * 1000.0);

		/* 播放结束 */
		if (SpeakDurationMs > 0 && Elapsed >= SpeakDurationMs)
		{
			StopSpeakClock();
			LipSmoother.relax(CurrentFace);
			if (!PendingSpeakAckId.IsEmpty())
			{
				SendAck(PendingSpeakAckId, TEXT("state"), TEXT("done"));
				PendingSpeakAckId.Reset();
			}
			OnSpeakEnd.Broadcast(ActiveSpeakId, TEXT(""));
		}
		else
		{
			const VisemeSample S = VisemeTimeline.sample(Elapsed, 50);
			if (!S.primary.empty())
			{
				for (const CurveWeight& W : viseme_arkit(S.primary))
					Vis[W.curve] = W.weight * S.primary_w;
			}
			if (!S.secondary.empty())
			{
				for (const CurveWeight& W : viseme_arkit(S.secondary))
				{
					const float Add = W.weight * S.secondary_w;
					const auto It = Vis.find(W.curve);
					if (It != Vis.end()) It->second = FMath::Max(It->second, Add);
					else Vis[W.curve] = Add;
				}
			}
		}
	}

	/* 3) 表情 + 口型合成 → 叠加视线 → 平滑 → 写面部 */
	CurveMap Target = compose_face(SmoothedExpr, Vis, 1.0f);

	/* 视线（eyeLook*）与表情/口型几乎不共享曲线，相加后钳到 0~1 即可
	 *（映射表实现要点：叠加后必须 clamp，超 1 会穿模） */
	for (const auto& KV : SmoothedGaze)
	{
		float& V = Target[KV.first];
		V = FMath::Clamp(V + KV.second, 0.f, 1.f);
	}

	LipSmoother.step(Target, CurrentFace);
	ApplyFace(CurrentFace);

	/* 4) 翻译成 RigLogic 控制曲线（真正驱动脸部的通道） */
	if (bInjectRigLogicCurves)
	{
		ApplyControlCurves(CurrentFace);
	}
}

/* ============================ 静态自检 ============================
 * 无需 GameInstance，可在 commandlet / 引擎启动期调用。
 * 目的是把"配置写了但没生效"这类问题在接入前就暴露出来。 */

FString UGuideDriverSubsystem::RunSelfTest(bool& bAllOk)
{
	TArray<FString> Lines;
	int32 Fail = 0;

	auto Check = [&Lines, &Fail](bool bCond, const TCHAR* Label, const FString& Detail)
	{
		Lines.Add(FString::Printf(TEXT("%s %s%s"),
			bCond ? TEXT("[ OK ]") : TEXT("[FAIL]"),
			Label,
			Detail.IsEmpty() ? TEXT("") : *FString::Printf(TEXT("   %s"), *Detail)));
		if (!bCond) ++Fail;
	};

	/* --- 0. 协议身份 --- */
	{
		const FString Proto = UTF8_TO_TCHAR(kProtocolName);
		Check(kProtocolVersion == 1 && Proto == TEXT("guide-driver"),
			TEXT("协议身份"),
			FString::Printf(TEXT("v=%d proto=%s"), kProtocolVersion, *Proto));
	}

	/* --- 1. 跨模块链接：真的去调用 GuideCore 的导出符号 ---
	 * 这一步是重点：GuideCore 与 GuideDriver 是两个独立的 dylib，
	 * 只有导出宏正确时才能在这个进程里解析成功。 */
	{
		std::string Err;
		const JsonValue Msg = json_parse(
			std::string("{\"v\":1,\"proto\":\"guide-driver\",\"type\":\"gaze\",")
			+ std::string("\"id\":\"self-gaze\",\"seq\":1,\"payload\":{\"x\":0.1,\"y\":-0.2,\"headTurn\":5}}"),
			&Err);
		Check(Err.empty(), TEXT("GuideCore::json_parse 调用"),
			FString::Printf(TEXT("err=[%s]"), *FString(UTF8_TO_TCHAR(Err.c_str()))));

		const Verdict Ok = validate(Msg);
		Check(Ok.ok, TEXT("GuideCore::validate 放行合法指令"),
			FString::Printf(TEXT("error=[%s]"), *FString(UTF8_TO_TCHAR(Ok.error.c_str()))));

		std::string Err2;
		const JsonValue Bad = json_parse(
			std::string("{\"v\":1,\"proto\":\"guide-driver\",\"type\":\"teleport\",\"id\":\"self-bad\"}"), &Err2);
		const Verdict Rejected = validate(Bad);
		Check(!Rejected.ok, TEXT("GuideCore::validate 拦截非法 type"),
			FString::Printf(TEXT("error=[%s]"), *FString(UTF8_TO_TCHAR(Rejected.error.c_str()))));
	}

	/* --- 2. 语义表完整性 --- */
	{
		const int32 NVis = UE_ARRAY_COUNT(kVisemes);
		const int32 NGes = UE_ARRAY_COUNT(kGestures);
		const int32 NMood = UE_ARRAY_COUNT(kMoods);
		Check(NVis == 15, TEXT("VISEME 表 15 项"), FString::Printf(TEXT("实际 %d"), NVis));
		Check(NGes == 10, TEXT("GESTURE 表 10 项"), FString::Printf(TEXT("实际 %d"), NGes));
		Check(NMood == 10, TEXT("MOOD 表 10 项"), FString::Printf(TEXT("实际 %d"), NMood));

		/* 每个 viseme 都要能查到 ARKit 权重（sil 允许为空 = 闭嘴） */
		int32 EmptyCount = 0;
		for (int32 i = 0; i < NVis; ++i)
		{
			const std::string Name(kVisemes[i]);
			if (Name != "sil" && viseme_arkit(Name).empty()) ++EmptyCount;
		}
		Check(EmptyCount == 0, TEXT("每个非 sil 的 viseme 都有 ARKit 权重表"),
			FString::Printf(TEXT("缺 %d 个"), EmptyCount));

		/* 每个 mood 都要能映射到非空表情预设 */
		int32 BadMood = 0;
		for (int32 i = 0; i < NMood; ++i)
			if (mood_arkit(std::string(kMoods[i].name)).empty()) ++BadMood;
		Check(BadMood == 0, TEXT("每个 mood 都有 ARKit 表情预设"),
			FString::Printf(TEXT("缺 %d 个"), BadMood));

		/* 每个 gesture 都要有 animSeq 资源名 */
		int32 BadGes = 0;
		for (int32 i = 0; i < NGes; ++i)
			if (!kGestures[i].anim_seq || !*kGestures[i].anim_seq) ++BadGes;
		Check(BadGes == 0, TEXT("每个 gesture 都有 animSeq 名"),
			FString::Printf(TEXT("缺 %d 个"), BadGes));
	}

	/* --- 3. 门控语义（与协议文档 §8 一致） ---
	 * 注意：本类是成员函数，类里的成员 `SeqGate` / `SpeechGate` 会隐藏同名类型，
	 * 因此这里必须写 `guide::` 限定（否则报 "must use 'class' tag"）。 */
	{
		guide::SeqGate Gate;
		const bool A = Gate.accept(1), B = Gate.accept(1), C = Gate.accept(0), D = Gate.accept(2);
		Check(A && !B && C && D, TEXT("seq：递增通过 / 重复丢弃 / 0 恒通过"),
			FString::Printf(TEXT("1=%d 重复1=%d 0=%d 2=%d"), A, B, C, D));

		guide::SpeechGate Sg;
		const bool S1 = Sg.on_speak("start", "u1", "hi", 500).event == SpeechGate::Event::Started;
		const bool S2 = Sg.on_speak("start", "u1", "hi", 500).event == SpeechGate::Event::Ignored;
		const bool S3 = Sg.on_speak("start", "u2", "hi2", 500).event == SpeechGate::Event::Replaced;
		Check(S1 && S2 && S3, TEXT("speak：同 id 重发忽略 / 新 id 打断替换"),
			FString::Printf(TEXT("start=%d 重发=%d 新id=%d"), S1, S2, S3));
	}

	/* --- 4. 运行环境：模块与依赖 --- */
	{
		Check(FModuleManager::Get().IsModuleLoaded(TEXT("GuideDriver")),
			TEXT("GuideDriver 模块已加载"), TEXT(""));
		Check(FModuleManager::Get().IsModuleLoaded(TEXT("GuideCore")),
			TEXT("GuideCore 模块已加载"), TEXT(""));
		Check(FModuleManager::Get().ModuleExists(TEXT("WebSockets")),
			TEXT("WebSockets 模块可用（指令通道依赖）"), TEXT(""));
	}

	bAllOk = (Fail == 0);
	Lines.Add(FString::Printf(TEXT("\n结果：%s（失败 %d 项）"),
		Fail == 0 ? TEXT("全部通过") : TEXT("存在失败项"), Fail));
	return FString::Join(Lines, TEXT("\n"));
}
