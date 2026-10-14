/* ==========================================================================
 * GuideFaceAnimInstance —— MetaHuman RigLogic 控制曲线注入（原生 AnimInstance）
 * --------------------------------------------------------------------------
 * 为什么要它：
 *   新版 MetaHuman（MetaHumanCharacter / UHM）的面部变形由 **RigLogic** 驱动，
 *   而 RigLogic 的输入不是形态键、也不是"随便写一条曲线"——
 *   它只读 **主 AnimInstance 输出 pose 的曲线**（经 PostProcess ABP 的
 *   LinkedInputPose → FAnimNode_RigLogic::UpdateControlCurves 传入），
 *   曲线名必须是 DNA 的 raw control 名（实测为 CTRL_expressions_*）。
 *
 *   但是：
 *     - Mesh->SetMorphTarget() / Anim->SetMorphTarget() 写的是 RigLogic 的**输出**，
 *       RigLogic 每帧重算会把它们覆盖掉 → 无效。
 *     - Anim->OverrideCurveValue() 只写进 proxy 的 AnimationCurves（供
 *       GetCurveValue 用），**不会**进入 pose 曲线 → RigLogic 也读不到。
 *     - 默认的脸部 ABP（ABP_Face）是 CopyPoseFromMesh 直通，本身不产生控制曲线，
 *       整个工程里没有任何东西在驱动 RigLogic → 脸永远中性。
 *
 *   本类用最小代价补上这一环：
 *     1) 自定义 FAnimInstanceProxy::Evaluate —— 原生产出 pose（参考姿态）
 *        并把驱动层每帧给的控制曲线写进 Output.Curve；
 *     2) 骨骼网格自身的 PostProcessAnimBlueprint（ABP_Face_PostProcess，含 RigLogic）
 *        照常运行，于是 RigLogic 收到控制曲线 → 关节 + 形态键被正确驱动。
 *
 *   另外还同时写一份到 PostProcess 实例的 OverrideCurveValue：
 *   那是 BP 端 GetCurveValue 的通道，备份作用，无副作用。
 * ========================================================================== */
#pragma once

#include "CoreMinimal.h"
#include "Animation/AnimInstance.h"
#include "HAL/CriticalSection.h"

#include "GuideFaceAnimInstance.generated.h"

struct FGuideFaceAnimInstanceProxy;

UCLASS()
class GUIDEDRIVER_API UGuideFaceAnimInstance : public UAnimInstance
{
	GENERATED_BODY()

public:
	UGuideFaceAnimInstance();

	virtual FAnimInstanceProxy* CreateAnimInstanceProxy() override;

	/** 驱动层每帧写入（游戏线程调用）。传空 Map 即复位为中性。 */
	void SetControlCurves(const TMap<FName, float>& InCurves);

	/** 设置姿势源（Body 骨骼网格，游戏线程调用）。
	 * Evaluate 时按同名骨骼把它的姿势拷进本实例输出 ——
	 * 原 ABP_Face 的 CopyPoseFromMesh 职责由这里补上。
	 * 不设置则输出参考姿态（groom binding 将看到冻结骨骼）。 */
	void SetPoseSource(TWeakObjectPtr<USkeletalMeshComponent> InSource) { PoseSource = InSource; }

private:
	friend struct FGuideFaceAnimInstanceProxy;

	/** Evaluate 在动画工作线程执行，与游戏线程写入互斥 */
	mutable FCriticalSection CurveLock;
	TMap<FName, float> ControlCurves;
	/** 姿势源：Body 骨骼网格（groom binding 依赖主实例姿势跟随头部运动） */
	TWeakObjectPtr<USkeletalMeshComponent> PoseSource;
};
