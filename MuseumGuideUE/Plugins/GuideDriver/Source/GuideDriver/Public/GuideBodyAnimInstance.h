/* ==========================================================================
 * GuideBodyAnimInstance —— 身体动作（语义手势）驱动
 * --------------------------------------------------------------------------
 * 为什么需要它：
 *   协议里的 10 个语义动作（nod/shake/tilt/bow/wave/present/think/listen/
 *   point/shrug）在工程与引擎里**都没有现成动画资源**（引擎只带 MetaHuman
 *   骨架的走/跑/站立待机）。若什么都不做，数字人只能像根木桩站着。
 *
 *   本类用"原生 AnimInstance + 程序化姿态"补上这一环，并预留资源通道：
 *     基础层：采样同骨架的待机动画（默认 AS_MH_Neutral_Stand_Idle_Loop，
 *             MetaHuman 官方 10 秒站立循环，无需重定向）；资源缺失时回退
 *             参考姿态 + 程序化微动（呼吸/重心）—— 保证永远"像活人"。
 *     手势层：在基础姿态上叠加按时间包络驱动的骨骼旋转，
 *             blendIn(默认180ms) → 保持 → blendOut(默认260ms)。
 *
 * 关键技术点（避免"改了没反应"）：
 *   骨骼旋转**不按骨骼局部轴猜**，而是把"网格空间轴"换算到骨骼父空间：
 *       设 P = 该骨骼父级的网格空间旋转，A_mesh = 期望旋转轴（前/右/上）
 *       则局部轴 a = P⁻¹ · A_mesh，新局部旋转 L' = Rot(a, θ) · L
 *   这样手势可以用"前倾 10°""右臂外展 85°"这种直觉量描述，
 *   与各骨骼朝向无关，一次写对。
 *
 *   注意：默认 ABP（如果有）会是节点图求值；本类 Evaluate 返回 true
 *   自绘姿态，**跳过节点图**（与 UGuideFaceAnimInstance 同构）。
 * ========================================================================== */
#pragma once

#include "CoreMinimal.h"
#include "Animation/AnimInstance.h"
#include "HAL/CriticalSection.h"

#include "GuideBodyAnimInstance.generated.h"

class UAnimSequence;

UCLASS(Config = Game)
class GUIDEDRIVER_API UGuideBodyAnimInstance : public UAnimInstance
{
	GENERATED_BODY()

public:
	UGuideBodyAnimInstance();

	virtual FAnimInstanceProxy* CreateAnimInstanceProxy() override;
	virtual void NativeUpdateAnimation(float DeltaSeconds) override;

	/** 触发一个语义手势。GameThread 调用；同名词重复触发会重头开始。 */
	void TriggerGesture(const FString& GestureName, float DurationSec, float BlendInSec, float BlendOutSec);

	/** 清空当前手势（回到待机）。 */
	void ClearGesture();

	/** 设定视线目标（头颈朝向），协议 §4.5 gaze 的头颈部分。
	 *  YawDeg  偏航：正 = 向角色自己的右侧转（已含缩放，协议建议 0.6）
	 *  PitchDeg 俯仰：正 = 低头向下看
	 *  GameThread 调用；内部走弹簧插值，目标突变不会生硬跳变。 */
	void SetGazeTarget(float YawDeg, float PitchDeg);

	/** 视线回中（弹簧自然归零，非瞬变）。 */
	void ResetGaze();

	/** 视线微摆幅度（度，0=关）：静止注视时叠加极缓的环顾摆动，
	 *  避免"机器人盯人"感（协议 §4.5 建议）。 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideBody|Gaze", meta = (ClampMin = "0.0", ClampMax = "6.0"))
	float GazeSwayDeg = 1.4f;

	/** 视线弹簧刚度（越大越"跟手"。原协议建议 8~12 偏柔，交互实测
	 *  10 时头部 90% 收敛约 1.2s，观感拖沓；30 时约 0.35s，兼顾自然）。
	 *  ini 节：[/Script/GuideDriver.GuideBodyAnimInstance] */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideBody|Gaze", meta = (ClampMin = "1.0", ClampMax = "60.0"))
	float GazeStiffness = 30.f;

	/** 基础待机动画（必须与身体骨架同源）。留空 = 参考姿态 + 程序化微动。 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GuideBody")
	FSoftObjectPath IdleAnimationPath;

	/** 待机动画播放速率 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GuideBody", meta = (ClampMin = "0.1", ClampMax = "3.0"))
	float IdlePlayRate = 1.0f;

	/** 程序化待机微动幅度（呼吸/重心）倍率，0 = 关 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GuideBody", meta = (ClampMin = "0.0", ClampMax = "3.0"))
	float IdleMotionScale = 1.0f;

	/** 动捕序列目录（Content 内相对路径，以 / 结尾）。
	 *  触发手势时优先播放 <目录><前缀><手势名> 的 AnimSequence（真人动捕），
	 *  加载不到才回退程序化姿态表。命名例：/Game/Animations/Mocap/AS_MH_wave */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideBody|Mocap")
	FString MocapAnimDir = TEXT("/Game/Animations/Mocap/");

	/** 动捕序列资源名前缀 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideBody|Mocap")
	FString MocapAnimPrefix = TEXT("AS_MH_");

	/** 动捕手势幅度总倍率（重定向偏差微调用） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GuideBody|Mocap", meta = (ClampMin = "0.0", ClampMax = "2.0"))
	float MocapScale = 1.0f;

	/** 手势幅度总倍率（调参用） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GuideBody", meta = (ClampMin = "0.0", ClampMax = "3.0"))
	float GestureScale = 1.0f;

	/** 每帧把"解析不到的骨骼名"打一次日志（排查命名用） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GuideBody")
	bool bLogMissingBones = true;

private:
	friend struct FGuideBodyAnimInstanceProxy;

	/* 状态由游戏线程（NativeUpdateAnimation）推进，动画线程（Evaluate）读取 */
	mutable FCriticalSection StateLock;
	FName ActiveGesture = NAME_None;
	float GestureElapsed = 0.f;
	float GestureDuration = 1.f;
	float GestureBlendIn = 0.18f;
	float GestureBlendOut = 0.26f;
	/* 当前手势若命中动捕序列则指向它（Evaluate 逐骨混合，跳过程序化表） */
	TWeakObjectPtr<UAnimSequence> ActiveMocap;
	float IdleTime = 0.f;

	/* ---- 视线层（头颈朝向，协议 §4.5 gaze）----
	 * 目标由驱动层写（GameThread），当前值由 NativeUpdateAnimation 弹簧推进，
	 * Evaluate（动画线程）只读当前值。 */
	float GazeYawTarget = 0.f;
	float GazePitchTarget = 0.f;
	float GazeYawCur = 0.f;
	float GazePitchCur = 0.f;
	float GazeYawVel = 0.f;
	float GazePitchVel = 0.f;

	/* 已加载的待机动画（构造/首次更新时同步加载） */
	UPROPERTY(Transient)
	UAnimSequence* CachedIdle = nullptr;
	bool bIdleResolved = false;

	/* ---- 动捕序列层（协议手势名 → AnimSequence）----
	 * 启动时按 MocapAnimDir+MocapAnimPrefix+手势名 约定扫描一次并缓存；
	 * 播放时对基础姿态做带包络的逐骨混合（真人动捕优先，缺资源回退程序化表）。 */
	UPROPERTY(Transient)
	TMap<FName, TObjectPtr<UAnimSequence>> CachedMocap;
	bool bMocapResolved = false;

	/* 已打印过"解析不到骨骼"的名单 */
	TSet<FName> ReportedMissingBones;
};
