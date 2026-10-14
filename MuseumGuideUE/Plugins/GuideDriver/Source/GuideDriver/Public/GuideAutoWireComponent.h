/* ==========================================================================
 * GuideAutoWireComponent —— 导览数字人自动接线组件
 * --------------------------------------------------------------------------
 * 目的：省去手写蓝图节点。挂到承载 MetaHuman 的 Actor（如 BP_MH_MuseumGuide）
 * 上后，BeginPlay 自动完成指南 §4 的最小接线：
 *   1. 查 GuideDriverSubsystem（GameInstance Subsystem，引擎自动挂载）
 *   2. Connect(GatewayUrl)
 *   3. 找到本 Actor 的脸部 SkeletalMeshComponent → RegisterFaceTarget
 *      （MetaHuman 构建产物的脸部子组件名固定为 "Face"，同时兜底按
 *        骨骼网格资源路径含 "Face" 匹配）
 * 口型/表情驱动是插件内部行为，无需蓝图；OnGesture/OnGaze 等表现层委托
 * 仍可由项目蓝图按需绑定。
 * ========================================================================== */
#pragma once

#include "Components/ActorComponent.h"
#include "GuideAutoWireComponent.generated.h"

class UGuideDriverSubsystem;
class USkeletalMeshComponent;

UCLASS(ClassGroup = (Guide), meta = (BlueprintSpawnableComponent))
class GUIDEDRIVER_API UGuideAutoWireComponent : public UActorComponent
{
	GENERATED_BODY()

public:
	UGuideAutoWireComponent();

	virtual void BeginPlay() override;

	/* 指令网关地址。本地联调默认独立网关 ue-gateway.js 的 8890；
	 * 正式部署指向 app-server（默认 8080）。 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GuideAutoWire")
	FString GatewayUrl = TEXT("ws://127.0.0.1:8890/");

	/* 脸部子组件名。留空 = 自动探测（组件名或网格资源路径含 "Face"）。 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GuideAutoWire")
	FName FaceComponentName = NAME_None;

	/* 身体子组件名。留空 = 自动探测（组件名或网格资源路径含 "Body"）。
	 * 语义手势（点头/招手/欠身…）写在身体网格上。 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GuideAutoWire")
	FName BodyComponentName = NAME_None;

	/* 连接建立后是否发 control hello 握手（透传给 Subsystem） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GuideAutoWire")
	bool bHandshakeOnConnect = true;

	/* 注册脸部目标时自动跑形态键/曲线诊断（结果写日志） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GuideAutoWire")
	bool bAutoDiagnoseOnRegister = true;

private:
	/* BeginPlay 时 MetaHuman 子组件可能尚未就绪，短重试直到找到脸部 */
	void TryWire();
	USkeletalMeshComponent* FindFaceMesh() const;
	USkeletalMeshComponent* FindBodyMesh(const USkeletalMeshComponent* Exclude) const;

	UGuideDriverSubsystem* GetSubsystem() const;

	int32 RemainingRetries = 0;
	FTimerHandle RetryHandle;
};
