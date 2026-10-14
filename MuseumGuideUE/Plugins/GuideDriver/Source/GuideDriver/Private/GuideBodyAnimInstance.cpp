/* GuideBodyAnimInstance 实现：语义手势程序化驱动。 */

#include "GuideBodyAnimInstance.h"

#include "Animation/AnimInstanceProxy.h"
#include "Animation/AnimSequence.h"
#include "Animation/AnimationAsset.h"      /* FAnimExtractContext */
#include "Animation/AnimationPoseData.h"   /* FAnimationPoseData */
#include "BoneContainer.h"
#include "BonePose.h"                      /* FCompactPose 辅助 */
#include "Components/SkeletalMeshComponent.h"
#include "Engine/SkeletalMesh.h"
#include "Animation/Skeleton.h"
#include "Misc/ScopeLock.h"

DEFINE_LOG_CATEGORY_STATIC(LogGuideBody, Log, All);

/* ============================ 手势姿态表 ============================
 * 轴向约定（网格空间轴，2026-10-09 探针实测标定，正角为绕该轴右手定则）：
 *   绕 X：头/脊柱 +X=仰头/后仰、-X=低头/前倾；手臂 +X=前抬（屈曲）
 *   绕 Y：+Y=向她右侧歪头/侧弯；右臂 +Y=外展（侧举）、左臂取负
 *   绕 Z：+Z=向她右侧转头/转身；手臂 +Z=内收贴身（不用）
 * 同一条骨骼可写多条 delta，按表内顺序叠加（父先于子，链式换算才正确）。
 */
enum class EGuideBodyMotion : uint8
{
	Hold,   /* 静态保持：角度 = 幅度 × 包络 */
	Sine,   /* 正弦摆动：角度 = 幅度 × 包络 × sin(2π·周期数·u + 相位)，周期数绑定动作进度 */
	SineT,  /* 时间正弦：角度 = 幅度 × 包络 × sin(2π·频率Hz·已播秒数 + 相位)，频率与时长无关 */
};

struct FBodyBoneDelta
{
	const TCHAR* Bone;
	float AxisX, AxisY, AxisZ;
	float Degrees;
	EGuideBodyMotion Motion;
	float Cycles;
	float Phase;
};

#define BD_HOLD(Bone, AX, AY, AZ, Deg) \
	{ TEXT(Bone), AX, AY, AZ, Deg, EGuideBodyMotion::Hold, 0.f, 0.f }
#define BD_SINE(Bone, AX, AY, AZ, Deg, Cyc, Ph) \
	{ TEXT(Bone), AX, AY, AZ, Deg, EGuideBodyMotion::Sine, Cyc, Ph }
#define BD_SINET(Bone, AX, AY, AZ, Deg, Hz, Ph) \
	{ TEXT(Bone), AX, AY, AZ, Deg, EGuideBodyMotion::SineT, Hz, Ph }

/* 轴向约定（探针实测标定，2026-10-09；网格空间，正角=绕该轴右手定则）：
 *   绕 X：+X = 仰头 / 脊柱后仰 / 手臂前抬（前平举）；低头、欠身取负
 *   绕 Y：+Y = 头向她右侧歪 / 脊柱向右弯 / 右臂外展（侧平举）
 *   绕 Z：+Z = 头 / 躯干向她右侧转；右臂 +Z = 贴身内收，禁用
 * 同一骨骼可写多条 delta，按表内顺序叠加；父骨骼必须排在子骨骼之前。 */

/* 点头：头/颈绕 X 正弦 2 次（-X = 低头） */
static const FBodyBoneDelta kG_nod[] = {
	BD_SINE("head",    1, 0, 0, -18.f, 2.f, 0.f),
	BD_SINE("neck_01", 1, 0, 0,  -6.f, 2.f, 0.f),
};

/* 摇头：head 绕 Z 大幅正弦往复（单条 delta——多条同骨组合实测会被吞掉） */
static const FBodyBoneDelta kG_shake[] = {
	BD_SINE("head",    0, 0, 1,  40.f, 2.f, 0.f),
};

/* 歪头：头/颈绕 Y 静态（+ = 向她右肩歪） */
static const FBodyBoneDelta kG_tilt[] = {
	BD_HOLD("head",    0, 1, 0,  15.f),
	BD_HOLD("neck_01", 0, 1, 0,   6.f),
};

/* 欠身：脊柱链绕 X 取负（前倾），头颈随动微低 */
static const FBodyBoneDelta kG_bow[] = {
	BD_HOLD("spine_02", 1, 0, 0, -14.f),
	BD_HOLD("spine_03", 1, 0, 0,  -9.f),
	BD_HOLD("neck_01",  1, 0, 0,  -8.f),
	BD_HOLD("head",     1, 0, 0, -10.f),
};

/* 招手（2026-10-09 二次修：肘自然向前外打开，不内扣）
 * 要点：上臂需同时 外展(绕Y) + 前屈(绕X)，只外展会把肘锁在身体侧平面 → 内扣僵硬 */
static const FBodyBoneDelta kG_wave[] = {
	BD_HOLD("clavicle_r", 1, 0, 0,  12.f),
	/* 参考照（打招呼01/02）标定：上臂外展 62°（肘≈肩高）、肘屈 102°（前臂过竖直、
	 * 手举到头侧耳高）、手腕旋后使掌心完全打开正对观众，2.4Hz 左右挥摆。 */
	BD_HOLD("upperarm_r", 0, 1, 0,  62.f),
	BD_HOLD("lowerarm_r", 0, 1, 0, 102.f),
	/* 手腕勘误（wj 实证）：前臂竖直时长轴≈网格 Z——掌心旋拧用 Z（±90 待验符号），
	 * 左右挥摆用 X（绕前后轴）；此前 X95 实为把手向前压倒 95°，已废弃 */
	BD_HOLD("hand_r",     0, 0, 1, -92.f),
	BD_SINET("hand_r",    1, 0, 0,  14.f, 2.4f, 0.f),
	/* 参考照手指张开：静置已蜷约 25-30°，-30/-22/-12 恢复伸直 */
	BD_HOLD("index_01_r",  0, 1, 0, -36.f),
	BD_HOLD("middle_01_r", 0, 1, 0, -36.f),
	BD_HOLD("ring_01_r",   0, 1, 0, -36.f),
	BD_HOLD("pinky_01_r",  0, 1, 0, -36.f),
	BD_HOLD("index_02_r",  0, 1, 0, -26.f),
	BD_HOLD("middle_02_r", 0, 1, 0, -26.f),
	BD_HOLD("ring_02_r",   0, 1, 0, -26.f),
	BD_HOLD("pinky_02_r",  0, 1, 0, -26.f),
	BD_HOLD("index_03_r",  0, 1, 0, -12.f),
	BD_HOLD("middle_03_r", 0, 1, 0, -12.f),
	BD_HOLD("ring_03_r",   0, 1, 0, -12.f),
	BD_HOLD("pinky_03_r",  0, 1, 0, -12.f),
	BD_SINET("hand_r",    0, 1, 0,  18.f, 2.4f, 0.f),
};

/* 介绍展示：双臂前抬 45°，掌心向上由前臂绕 X 微旋带出 */
static const FBodyBoneDelta kG_present[] = {
	BD_HOLD("spine_02",   1, 0, 0,  -5.f),
	BD_HOLD("clavicle_r", 1, 0, 0,   8.f),
	BD_HOLD("upperarm_r", 1, 0, 0,  45.f),
	BD_HOLD("lowerarm_r", 1, 0, 0,  18.f),
	BD_HOLD("clavicle_l", 1, 0, 0,   8.f),
	BD_HOLD("upperarm_l", 1, 0, 0,  45.f),
	BD_HOLD("lowerarm_l", 1, 0, 0,  18.f),
};

/* 托腮思考：右臂前抬 + 小臂大幅上折，手收向下巴；低头由 head 承担、微歪由 neck_01 承担
 * （每骨一条 delta——同骨多条组合实测不可靠） */
static const FBodyBoneDelta kG_think[] = {
	BD_HOLD("upperarm_r", 1, 0, 0,  52.f),
	BD_HOLD("lowerarm_r", 1, 0, 0, 102.f),
	BD_HOLD("head",       1, 0, 0,  -8.f),
	BD_HOLD("neck_01",    0, 1, 0,   7.f),
};

/* 倾听：头向右歪 + 上身微侧前倾（每骨一条） */
static const FBodyBoneDelta kG_listen[] = {
	BD_HOLD("spine_02", 1, 0, 0,  -6.f),
	BD_HOLD("spine_03", 0, 1, 0,   6.f),
	BD_HOLD("neck_01",  0, 1, 0,   8.f),
	BD_HOLD("head",     0, 1, 0,  18.f),
};

/* 指向：右臂前平举指向前方，肘基本伸直 */
static const FBodyBoneDelta kG_point[] = {
	BD_HOLD("clavicle_r", 1, 0, 0,   8.f),
	BD_HOLD("upperarm_r", 1, 0, 0,  80.f),
	BD_HOLD("lowerarm_r", 1, 0, 0,  10.f),
	BD_HOLD("hand_r",     1, 0, 0,  -8.f),
};

/* 摊手（shrug）：双臂外张 + 前臂前摆翻掌 + 歪头，表达"无可奈何"
 * （clavicle 两个轴实测均无法抬起肩部，弃用锁骨方案） */
static const FBodyBoneDelta kG_shrug[] = {
	BD_HOLD("upperarm_r", 0, 1, 0,  20.f),
	BD_HOLD("upperarm_l", 0, 1, 0, -20.f),
	BD_HOLD("lowerarm_r", 1, 0, 0,  38.f),
	BD_HOLD("lowerarm_l", 1, 0, 0,  38.f),
	BD_HOLD("hand_r",     0, 1, 0,  20.f),
	BD_HOLD("hand_l",     0, 1, 0,  20.f),
	BD_HOLD("head",       0, 1, 0,   8.f),
	BD_HOLD("head",       1, 0, 0,  -5.f),
};

struct FGestureEntry
{
	const TCHAR* Name;
	const FBodyBoneDelta* Deltas;
	int32 Num;
	float DefaultDurationSec;
};

/* 与《驱动协议 v1》§4.4 的十个语义动作一一对应 */
static const FGestureEntry kGestureTable[] = {
	{ TEXT("nod"),     kG_nod,     UE_ARRAY_COUNT(kG_nod),     1.60f },
	{ TEXT("shake"),   kG_shake,   UE_ARRAY_COUNT(kG_shake),   2.40f },
	{ TEXT("tilt"),    kG_tilt,    UE_ARRAY_COUNT(kG_tilt),    2.00f },
	{ TEXT("bow"),     kG_bow,     UE_ARRAY_COUNT(kG_bow),     2.40f },
	{ TEXT("wave"),    kG_wave,    UE_ARRAY_COUNT(kG_wave),    1.90f },
	{ TEXT("present"), kG_present, UE_ARRAY_COUNT(kG_present), 2.60f },
	{ TEXT("think"),   kG_think,   UE_ARRAY_COUNT(kG_think),   3.00f },
	{ TEXT("listen"),  kG_listen,  UE_ARRAY_COUNT(kG_listen),  2.40f },
	{ TEXT("point"),   kG_point,   UE_ARRAY_COUNT(kG_point),   2.00f },
	{ TEXT("shrug"),   kG_shrug,   UE_ARRAY_COUNT(kG_shrug),   2.00f },
};

static const FGestureEntry* FindGestureEntry(const FString& Name)
{
	for (const FGestureEntry& E : kGestureTable)
	{
		if (Name.Equals(E.Name, ESearchCase::IgnoreCase)) return &E;
	}
	return nullptr;
}

/* 完全临界阻尼弹簧（与帧率无关、无过冲）——用于视线/头颈朝向的平滑逼近。
 * 引擎 Core 没提供现成的弹簧插值（FMath::SpringInterp 在 5.8 不存在），
 * 这里用标准的半隐式积分实现：刚度 W 越大越"跟手"，协议建议 8~12。 */
static FORCEINLINE void BodySpringTo(float& Pos, float& Vel, float Target, float Stiffness, float DeltaTime)
{
	const float W = FMath::Max(0.01f, Stiffness);
	const float F = 1.f + 2.f * DeltaTime * W;
	const float OO = W * W;
	const float HOO = DeltaTime * OO;
	const float HHOO = DeltaTime * HOO;
	const float Denom = F + HHOO;
	if (Denom < KINDA_SMALL_NUMBER) return;

	const float OldPos = Pos;
	Pos = (Pos * F + Vel * DeltaTime + Target * HHOO) / Denom;
	Vel = (Vel + HOO * (Target - OldPos)) / Denom;
}

/* 平滑步：3u²-2u³ */
static FORCEINLINE float BodySmoothStep(float U)
{
	U = FMath::Clamp(U, 0.f, 1.f);
	return U * U * (3.f - 2.f * U);
}

/* 时间包络：blendIn 升 → 保持 → blendOut 降；时长过短时自动退化为三角 */
static FORCEINLINE float BodyEnvelope(float U, float Duration, float BlendIn, float BlendOut)
{
	const float InT = (Duration > KINDA_SMALL_NUMBER) ? (BlendIn / Duration) : 0.f;
	const float OutT = (Duration > KINDA_SMALL_NUMBER) ? (BlendOut / Duration) : 0.f;

	if (InT > KINDA_SMALL_NUMBER && U < InT)
	{
		return BodySmoothStep(U / InT);
	}
	if (OutT > KINDA_SMALL_NUMBER && U > 1.f - OutT)
	{
		return BodySmoothStep((1.f - U) / OutT);
	}
	return 1.f;
}

/* ============================ Proxy ============================ */

struct FGuideBodyAnimInstanceProxy : public FAnimInstanceProxy
{
	FGuideBodyAnimInstanceProxy() {}
	explicit FGuideBodyAnimInstanceProxy(UGuideBodyAnimInstance* InInstance)
		: FAnimInstanceProxy(InInstance)
		, Owner(InInstance)
	{
	}

	virtual bool Evaluate(FPoseContext& Output) override;

	/* 骨骼名 → 紧凑姿态索引（骨骼不存在返回无效索引，调用方自行忽略） */
	static FCompactPoseBoneIndex FindBone(FPoseContext& Output, const TCHAR* BoneName)
	{
		const FBoneContainer& BC = Output.Pose.GetBoneContainer();
		const int32 SkeletonIdx = BC.GetPoseBoneIndexForBoneName(FName(BoneName));
		if (SkeletonIdx == INDEX_NONE) return FCompactPoseBoneIndex(INDEX_NONE);
		return BC.GetCompactPoseIndexFromSkeletonIndex(SkeletonIdx);
	}

	/* 在网格空间中、绕任意轴旋转一条骨骼：
	 *   P = 该骨骼父级的网格空间旋转；a = P⁻¹·A_mesh；L' = Rot(a,θ)·L
	 * 由于每次都实时向上遍历（读到的是已经改过的父级），
	 * 只要表内父骨骼排在子骨骼之前，链式（大臂→小臂→手）就是精确的。 */
	void ApplyMeshAxisRotation(FPoseContext& Output, FCompactPoseBoneIndex Bone,
		const FVector& AxisMesh, float Degrees)
	{
		if (!Bone.IsValid() || FMath::IsNearlyZero(Degrees)) return;

		const FCompactPoseBoneIndex Parent = Output.Pose.GetParentBoneIndex(Bone);
		const FQuat ParentMeshRot = Parent.IsValid() ? MeshSpaceRotation(Output, Parent) : FQuat::Identity;

		/* 网格空间轴 → 骨骼父空间轴 */
		const FVector AxisLocal = ParentMeshRot.Inverse().RotateVector(AxisMesh.GetSafeNormal());
		const FQuat Delta(AxisLocal, FMath::DegreesToRadians(Degrees));

		FTransform& T = Output.Pose[Bone];
		T.SetRotation((Delta * T.GetRotation()).GetNormalized());
	}

	/* 某骨骼在网格空间中的旋转 = 从根到它，逐级左乘局部旋转 */
	FQuat MeshSpaceRotation(FPoseContext& Output, FCompactPoseBoneIndex Bone)
	{
		const FCompactPoseBoneIndex Parent = Output.Pose.GetParentBoneIndex(Bone);
		const FQuat Local = Output.Pose[Bone].GetRotation();
		return Parent.IsValid() ? (MeshSpaceRotation(Output, Parent) * Local) : Local;
	}

	TWeakObjectPtr<UGuideBodyAnimInstance> Owner;
};

bool FGuideBodyAnimInstanceProxy::Evaluate(FPoseContext& Output)
{
	UGuideBodyAnimInstance* Inst = Owner.Get();
	if (!Inst)
	{
		Output.Pose.ResetToRefPose();
		return true;
	}

	/* ---------- 取状态快照 ---------- */
	FName Gesture;
	float U = 0.f, Duration = 1.f, BlendIn = 0.f, BlendOut = 0.f;
	float IdleT = 0.f, Scale = 1.f;
	float Elapsed = 0.f;
	float GazeYaw = 0.f, GazePitch = 0.f;
	UAnimSequence* Idle = nullptr;
	{
		FScopeLock Lock(&Inst->StateLock);
		Gesture = Inst->ActiveGesture;
		Duration = Inst->GestureDuration;
		BlendIn = Inst->GestureBlendIn;
		BlendOut = Inst->GestureBlendOut;
		IdleT = Inst->IdleTime;
		Scale = Inst->GestureScale;
		Elapsed = Inst->GestureElapsed;
		GazeYaw = Inst->GazeYawCur;
		GazePitch = Inst->GazePitchCur;
		Idle = Inst->CachedIdle;
		if (Duration > KINDA_SMALL_NUMBER)
		{
			U = FMath::Clamp(Inst->GestureElapsed / Duration, 0.f, 1.f);
		}
	}

	/* ---------- 1) 基础层：待机动画（同骨架）或参考姿态 ---------- */
	bool bBaseFromAnim = false;
	if (Idle && Output.AnimInstanceProxy)
	{
		if (Idle->GetSkeleton() == Output.AnimInstanceProxy->GetSkeleton())
		{
			FAnimationPoseData PoseData(Output);
			Idle->GetAnimationPose(PoseData,
				FAnimExtractContext(static_cast<double>(IdleT), /*bExtractRootMotion=*/false,
					FDeltaTimeRecord(), /*bLooping=*/true));
			bBaseFromAnim = true;
		}
		else if (Inst->bLogMissingBones)
		{
			UE_LOG(LogGuideBody, Warning,
				TEXT("[GuideBody] 待机动画骨架不匹配，回退参考姿态（动画=%s 网格=%s）"),
				*GetNameSafe(Idle->GetSkeleton()), *GetNameSafe(Output.AnimInstanceProxy->GetSkeleton()));
		}
	}

	if (!bBaseFromAnim)
	{
		Output.Pose.ResetToRefPose();

		/* 无待机资源时的程序化微动：呼吸 + 极缓重心摆，避免"木桩感" */
		const float IdleScale = Inst->IdleMotionScale;
		if (IdleScale > KINDA_SMALL_NUMBER)
		{
			const float Breath = FMath::Sin(2.f * PI * IdleT * 0.25f) * 1.2f * IdleScale;
			const float Sway = FMath::Sin(2.f * PI * IdleT * 0.08f) * 1.4f * IdleScale;
			const FCompactPoseBoneIndex BreathBone =
				Output.Pose.GetBoneContainer().GetCompactPoseIndexFromSkeletonIndex(
					Output.Pose.GetBoneContainer().GetPoseBoneIndexForBoneName(TEXT("spine_02")));
			const FCompactPoseBoneIndex SwayBone =
				Output.Pose.GetBoneContainer().GetCompactPoseIndexFromSkeletonIndex(
					Output.Pose.GetBoneContainer().GetPoseBoneIndexForBoneName(TEXT("pelvis")));
			ApplyMeshAxisRotation(Output, BreathBone, FVector(0, 1, 0), -Breath);
			ApplyMeshAxisRotation(Output, SwayBone, FVector(0, 0, 1), Sway);
		}
	}

	/* ---------- 1.4) 动捕手势序列层：与基础姿态逐骨混合 ----------
	 * 真人动捕数据自带手指/手腕/重心协调，整体替换基础姿态（含手臂全身），
	 * 用与程序化手势相同的时间包络做 in/out 平滑；视线层在混合之后叠加，
	 * 因此播动捕时头部仍能跟随观众。 */
	UAnimSequence* MocapSeq = nullptr;
	{
		FScopeLock Lock(&Inst->StateLock);
		MocapSeq = (Gesture != NAME_None) ? Inst->ActiveMocap.Get() : nullptr;
	}

	bool bMocapApplied = false;
	if (MocapSeq && Output.AnimInstanceProxy
		&& MocapSeq->GetSkeleton() == Output.AnimInstanceProxy->GetSkeleton())
	{
		const float W = BodyEnvelope(U, Duration, BlendIn, BlendOut) * Inst->MocapScale;
		if (W > KINDA_SMALL_NUMBER)
		{
			FPoseContext SeqCtx(Output);
			FAnimationPoseData SeqPoseData(SeqCtx);
			MocapSeq->GetAnimationPose(SeqPoseData,
				FAnimExtractContext(static_cast<double>(Elapsed), /*bExtractRootMotion=*/false,
					FDeltaTimeRecord(), /*bLooping=*/false));

			const int32 NumBones = FMath::Min(
				Output.Pose.GetNumBones(), SeqCtx.Pose.GetNumBones());
			for (int32 I = 0; I < NumBones; ++I)
			{
				const FCompactPoseBoneIndex Idx(I);
				Output.Pose[Idx].Blend(Output.Pose[Idx], SeqCtx.Pose[Idx], W);
			}
			bMocapApplied = true;
		}
		else
		{
			bMocapApplied = true; /* 包络为 0，等同没有序列层 */
		}
	}

	/* ---------- 1.5) 视线层：头颈朝向（协议 §4.5 gaze） ----------
	 * 偏航绕 mesh Z（+Z = 向角色右侧转），俯仰绕 mesh X（+X = 仰头，故低头取负）；
	 * 两者都按 头 → 颈 → 脊椎 分工，脊椎轻微跟随 —— 真人转头不是只有头在动。
	 * 静止时也叠加极缓的环顾微摆，否则像机器人在盯人（协议建议）。 */
	{
		const float Sway = (Inst->GazeSwayDeg > KINDA_SMALL_NUMBER)
			? (FMath::Sin(2.f * PI * IdleT * 0.11f)
				+ 0.45f * FMath::Sin(2.f * PI * IdleT * 0.29f)) * Inst->GazeSwayDeg
			: 0.f;

		const float Yaw = GazeYaw + Sway;
		const float Pitch = GazePitch;

		if (!FMath::IsNearlyZero(Yaw, 0.01f))
		{
			ApplyMeshAxisRotation(Output, FindBone(Output, TEXT("spine_03")), FVector(0, 0, 1), Yaw * 0.15f);
			ApplyMeshAxisRotation(Output, FindBone(Output, TEXT("neck_01")),  FVector(0, 0, 1), Yaw * 0.17f);
			ApplyMeshAxisRotation(Output, FindBone(Output, TEXT("neck_02")),  FVector(0, 0, 1), Yaw * 0.28f);
			ApplyMeshAxisRotation(Output, FindBone(Output, TEXT("head")),     FVector(0, 0, 1), Yaw * 0.55f);
		}

		if (!FMath::IsNearlyZero(Pitch, 0.01f))
		{
			ApplyMeshAxisRotation(Output, FindBone(Output, TEXT("neck_01")), FVector(1, 0, 0), -Pitch * 0.40f);
			ApplyMeshAxisRotation(Output, FindBone(Output, TEXT("head")),    FVector(1, 0, 0), -Pitch * 0.60f);
		}
	}

	/* ---------- 2) 手势层：叠加姿态（动捕序列已接管时跳过） ---------- */
	if (Gesture != NAME_None && !bMocapApplied)
	{
		const FGestureEntry* Entry = FindGestureEntry(Gesture.ToString());
		if (Entry)
		{
			const float W = BodyEnvelope(U, Duration, BlendIn, BlendOut);
			const FBoneContainer& BC = Output.Pose.GetBoneContainer();

			for (int32 i = 0; i < Entry->Num; ++i)
			{
				const FBodyBoneDelta& D = Entry->Deltas[i];

				float Angle = D.Degrees * Scale * W;
				if (D.Motion == EGuideBodyMotion::Sine)
				{
					Angle *= FMath::Sin(2.f * PI * D.Cycles * U + D.Phase);
				}
				else if (D.Motion == EGuideBodyMotion::SineT)
				{
					Angle *= FMath::Sin(2.f * PI * D.Cycles * Elapsed + D.Phase);
				}
				if (FMath::IsNearlyZero(Angle)) continue;

				const FName BoneName(D.Bone);
				const int32 SkeletonIdx = BC.GetPoseBoneIndexForBoneName(BoneName);
				if (SkeletonIdx == INDEX_NONE)
				{
					if (Inst->bLogMissingBones && !Inst->ReportedMissingBones.Contains(BoneName))
					{
						Inst->ReportedMissingBones.Add(BoneName);
						UE_LOG(LogGuideBody, Warning, TEXT("[GuideBody] 骨架里没有骨骼 %s（该条手势忽略）"), *BoneName.ToString());
					}
					continue;
				}

				const FCompactPoseBoneIndex CompactIdx = BC.GetCompactPoseIndexFromSkeletonIndex(SkeletonIdx);
				ApplyMeshAxisRotation(Output, CompactIdx, FVector(D.AxisX, D.AxisY, D.AxisZ), Angle);
			}
		}
	}

	return true;
}

/* ============================ AnimInstance ============================ */

UGuideBodyAnimInstance::UGuideBodyAnimInstance()
{
	RootMotionMode = ERootMotionMode::IgnoreRootMotion;

	/* 引擎自带的 MetaHuman 站立待机（与 metahuman_base_skel 同源，无需重定向） */
	IdleAnimationPath = FSoftObjectPath(TEXT(
		"/MetaHumanCharacter/Optional/Animation/UEFNAnimPreset/Locomotion/AS_MH_Neutral_Stand_Idle_Loop."
		"AS_MH_Neutral_Stand_Idle_Loop"));
}

FAnimInstanceProxy* UGuideBodyAnimInstance::CreateAnimInstanceProxy()
{
	return new FGuideBodyAnimInstanceProxy(this);
}

void UGuideBodyAnimInstance::NativeUpdateAnimation(float DeltaSeconds)
{
	Super::NativeUpdateAnimation(DeltaSeconds);

	/* 首次更新时同步加载待机动画并做一次骨架体检 */
	if (!bIdleResolved)
	{
		bIdleResolved = true;
		if (!IdleAnimationPath.IsValid())
		{
			UE_LOG(LogGuideBody, Log, TEXT("[GuideBody] 未配置待机动画，使用参考姿态 + 程序化微动"));
		}
		else
		{
			CachedIdle = Cast<UAnimSequence>(IdleAnimationPath.TryLoad());
			if (CachedIdle)
			{
				const USkeleton* IdleSkel = CachedIdle->GetSkeleton();
				/* UAnimInstance 在 5.8 没有 GetSkeleton()，从网格资产取 */
				const USkeletalMeshComponent* Comp = GetSkelMeshComponentUnchecked();
				const USkeletalMesh* MeshAsset = Comp ? Comp->GetSkeletalMeshAsset() : nullptr;
				const USkeleton* MeshSkel = MeshAsset ? MeshAsset->GetSkeleton() : nullptr;
				const bool bMatch = (IdleSkel && IdleSkel == MeshSkel);
				UE_LOG(LogGuideBody, Log,
					TEXT("[GuideBody] 待机动画已加载：%s（时长 %.2fs，骨架 %s）—— 与网格骨架%s"),
					*CachedIdle->GetName(), CachedIdle->GetPlayLength(),
					*GetNameSafe(IdleSkel), bMatch ? TEXT("一致") : TEXT("不一致，将回退参考姿态"));
			}
			else
			{
				UE_LOG(LogGuideBody, Warning, TEXT("[GuideBody] 待机动画加载失败：%s"),
					*IdleAnimationPath.ToString());
			}
		}
	}

	/* 动捕序列一次性扫描（按命名约定 <MocapAnimDir><MocapAnimPrefix><手势名>），
	 * 启动日志列出命中清单，作为"加载了哪版资源"的指纹 */
	if (!bMocapResolved)
	{
		bMocapResolved = true;
		FString Loaded;
		for (const FGestureEntry& E : kGestureTable)
		{
			const FString Path = MocapAnimDir + MocapAnimPrefix + E.Name;
			if (UAnimSequence* Seq = Cast<UAnimSequence>(
					FSoftObjectPath(Path).TryLoad()))
			{
				CachedMocap.Add(FName(E.Name), Seq);
				Loaded += FString::Printf(TEXT(" %s(%.2fs)"), E.Name, Seq->GetPlayLength());
			}
		}
		const FString Summary = Loaded.IsEmpty()
			? FString(TEXT("未找到任何动捕序列，全部回退程序化姿态表"))
			: Loaded;
		UE_LOG(LogGuideBody, Log, TEXT("[GuideBody] 动捕序列扫描完成（目录 %s%s）：%s"),
			*MocapAnimDir, *MocapAnimPrefix, *Summary);
	}

	FScopeLock Lock(&StateLock);

	/* 待机时间推进（10 秒循环，取模防长时间运行精度损失） */
	IdleTime += DeltaSeconds * IdlePlayRate;
	if (IdleTime > 120.f)
	{
		IdleTime = FMath::Fmod(IdleTime, 10.f);
	}

	/* 视线弹簧：向目标平滑逼近（协议要求"不要生硬旋转"）；
	 * 与帧率无关地收敛，切换目标时不会跳变。 */
	{
		const float Stiff = FMath::Max(1.f, GazeStiffness);
		BodySpringTo(GazeYawCur, GazeYawVel, GazeYawTarget, Stiff, DeltaSeconds);
		BodySpringTo(GazePitchCur, GazePitchVel, GazePitchTarget, Stiff, DeltaSeconds);
	}

	/* 手势时间推进；播完自动回待机 */
	if (ActiveGesture != NAME_None)
	{
		GestureElapsed += DeltaSeconds;
		if (GestureElapsed >= GestureDuration)
		{
			ActiveGesture = NAME_None;
			ActiveMocap = nullptr;
			GestureElapsed = 0.f;
		}
	}
}

void UGuideBodyAnimInstance::TriggerGesture(const FString& GestureName, float DurationSec,
	float BlendInSec, float BlendOutSec)
{
	const FGestureEntry* Entry = FindGestureEntry(GestureName);
	if (!Entry)
	{
		UE_LOG(LogGuideBody, Warning, TEXT("[GuideBody] 未实现的手势 '%s'（程序化表内无此项，静默忽略）"), *GestureName);
		return;
	}

	FScopeLock Lock(&StateLock);
	ActiveGesture = FName(*GestureName);
	GestureElapsed = 0.f;
	GestureBlendIn = FMath::Max(0.f, BlendInSec);
	GestureBlendOut = FMath::Max(0.f, BlendOutSec);

	/* 动捕序列优先：命中则时长取序列自然长度（协议时长仅作为回退参考） */
	if (TObjectPtr<UAnimSequence>* Found = CachedMocap.Find(ActiveGesture))
	{
		if (UAnimSequence* Seq = Found->Get())
		{
			ActiveMocap = Seq;
			GestureDuration = FMath::Max(0.20f, Seq->GetPlayLength());
			UE_LOG(LogGuideBody, Log, TEXT("[GuideBody] 触发动捕手势 '%s'：序列 %s（%.2fs，blend %.2f/%.2f）"),
				*GestureName, *Seq->GetName(), GestureDuration, GestureBlendIn, GestureBlendOut);
			return;
		}
	}

	ActiveMocap = nullptr;
	GestureDuration = FMath::Max(0.20f, DurationSec > 0.f ? DurationSec : Entry->DefaultDurationSec);
	UE_LOG(LogGuideBody, Log, TEXT("[GuideBody] 触发手势 '%s'：%.2fs（blend %.2f/%.2f，%d 条 delta，首条骨骼 %s 轴 %.0f°）"),
		*GestureName, GestureDuration, GestureBlendIn, GestureBlendOut, Entry->Num,
		Entry->Deltas[0].Bone, Entry->Deltas[0].Degrees);
}

void UGuideBodyAnimInstance::ClearGesture()
{
	FScopeLock Lock(&StateLock);
	ActiveGesture = NAME_None;
	ActiveMocap = nullptr;
	GestureElapsed = 0.f;
}

void UGuideBodyAnimInstance::SetGazeTarget(float YawDeg, float PitchDeg)
{
	FScopeLock Lock(&StateLock);
	/* 限幅：headTurn 协议上限 ±30°，缩放后本体不该超过 ±25°，
	 * 再大就"脖子拧断了"。 */
	GazeYawTarget = FMath::Clamp(YawDeg, -25.f, 25.f);
	GazePitchTarget = FMath::Clamp(PitchDeg, -15.f, 15.f);
}

void UGuideBodyAnimInstance::ResetGaze()
{
	FScopeLock Lock(&StateLock);
	GazeYawTarget = 0.f;
	GazePitchTarget = 0.f;
}
