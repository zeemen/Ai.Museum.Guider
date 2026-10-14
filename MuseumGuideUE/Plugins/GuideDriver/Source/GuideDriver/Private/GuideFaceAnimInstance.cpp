/* GuideFaceAnimInstance 实现：见头文件说明。 */

#include "GuideFaceAnimInstance.h"

#include "Animation/AnimInstanceProxy.h"
#include "Animation/AnimCurveTypes.h"
#include "Components/SkeletalMeshComponent.h"
#include "Engine/SkeletalMesh.h"
#include "Misc/ScopeLock.h"

struct FGuideFaceAnimInstanceProxy : public FAnimInstanceProxy
{
	FGuideFaceAnimInstanceProxy() {}
	explicit FGuideFaceAnimInstanceProxy(UGuideFaceAnimInstance* InInstance)
		: FAnimInstanceProxy(InInstance)
		, Owner(InInstance)
	{
	}

	/* 原生产出 pose：Body 姿势（同名骨骼拷贝）+ 控制曲线。
	 * 返回 true 表示"本 proxy 自己实现了求值"，引擎不再跑动画图。 */
	virtual bool Evaluate(FPoseContext& Output) override
	{
		Output.Pose.ResetToRefPose();

		if (UGuideFaceAnimInstance* Inst = Owner.Get())
		{
			/* 把 Body 的本地骨骼姿势按同名骨骼拷进来。
			 * 原因（2026-10-09 导览综合测试实证）：groom binding 读取的是
			 * 主实例的姿势输出 —— 若保持参考姿态，bow/转头时发丝会
			 * 冻结在身体空间（脸部渲染由 PostProcess 的 CopyPoseFromMesh
			 * 兜底不受影响，唯独 groom binding 跟随失效）。 */
			if (USkeletalMeshComponent* Src = Inst->PoseSource.Get())
			{
				if (const USkeletalMesh* SrcMesh = Src->GetSkeletalMeshAsset())
				{
					const FReferenceSkeleton& SrcRef = SrcMesh->GetRefSkeleton();
					const TArray<FTransform>& SrcCS = Src->GetComponentSpaceTransforms();
					const int32 SrcNum = FMath::Min(SrcRef.GetNum(), SrcCS.Num());

					/* 源组件空间 → 源本地空间（同名骨骼层级与本地坐标系一致） */
					SrcLocalScratch.SetNumUninitialized(SrcNum);
					for (int32 i = 0; i < SrcNum; ++i)
					{
						const int32 P = SrcRef.GetParentIndex(i);
						SrcLocalScratch[i] = (P == INDEX_NONE || P >= SrcNum)
							? SrcCS[i]
							: SrcCS[P].Inverse() * SrcCS[i];
					}

					/* 按名字映射写进紧凑姿势（compact → mesh 索引直转） */
					const FBoneContainer& BC = Output.Pose.GetBoneContainer();
					const FReferenceSkeleton& MyRef = BC.GetReferenceSkeleton();
					for (const FCompactPoseBoneIndex BI : Output.Pose.ForEachBoneIndex())
					{
						const FMeshPoseBoneIndex MeshIdx = BC.MakeMeshPoseIndex(BI);
						const int32 MeshIdxInt = MeshIdx.GetInt();
						if (MeshIdxInt == INDEX_NONE) continue;
						const FName BoneName = MyRef.GetBoneName(MeshIdxInt);
						const int32 S = SrcRef.FindBoneIndex(BoneName);
						if (S != INDEX_NONE && S < SrcNum)
						{
							Output.Pose[BI] = SrcLocalScratch[S];
						}
					}
				}
			}

			FScopeLock Lock(&Inst->CurveLock);
			for (const TPair<FName, float>& KV : Inst->ControlCurves)
			{
				Output.Curve.Set(KV.Key, KV.Value);
			}
		}

		return true;
	}

	/* Evaluate 每帧的工作缓冲（proxy 独占，动画线程单线程访问） */
	TArray<FTransform> SrcLocalScratch;

	TWeakObjectPtr<UGuideFaceAnimInstance> Owner;
};

UGuideFaceAnimInstance::UGuideFaceAnimInstance()
{
	/* 面部只做姿态注入，不参与根运动 */
	RootMotionMode = ERootMotionMode::IgnoreRootMotion;
}

FAnimInstanceProxy* UGuideFaceAnimInstance::CreateAnimInstanceProxy()
{
	return new FGuideFaceAnimInstanceProxy(this);
}

void UGuideFaceAnimInstance::SetControlCurves(const TMap<FName, float>& InCurves)
{
	FScopeLock Lock(&CurveLock);
	ControlCurves = InCurves;
}
