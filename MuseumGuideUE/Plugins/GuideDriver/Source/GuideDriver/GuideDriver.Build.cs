/* GuideDriver 模块：驱动协议的 UE 适配层（WebSocket / 指令分发 / 口型驱动）
 *
 * 依赖说明（重要）：
 *   这里刻意**不依赖任何 MetaHuman 模块**。原因是：
 *     1. "MetaHuman" 是插件名（MetaHuman.uplugin），不是模块名；
 *        MetaHuman 插件下的模块叫 MetaHumanCore / MetaHumanIdentity … 等，
 *        写 "MetaHuman" 会让 UBT 报 "Could not find definition for module"。
 *     2. 驱动 MetaHuman 表情/口型实际只需要 UAnimInstance::SetMorphTarget
 *        与 USkeletalMeshComponent::SetMorphTarget —— 都在 Engine 模块里。
 *   因此本插件只依赖 Engine + WebSockets，与 MetaHuman 的版本解耦，
 *   后续换 MetaHuman 版本或改用其它写实数字人资产都不需要改构建脚本。
 */
using UnrealBuildTool;

public class GuideDriver : ModuleRules
{
	public GuideDriver(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;

		PublicDependencyModuleNames.AddRange(new string[]
		{
			"Core",
			"GuideCore"      /* 协议核心：校验/门控/时间轴/混合（纯 C++） */
		});

		PrivateDependencyModuleNames.AddRange(new string[]
		{
			"CoreUObject",
			"Engine",        /* USkeletalMeshComponent / UAnimInstance / FTimerManager */
			"WebSockets",    /* 指令网关 WebSocket 通道 */
			"HairStrandsCore",/* UGroomComponent：展台模式关闭毛发模拟（防炸毛） */
			"Niagara"         /* UNiagaraComponent：展台模式停用头发粒子系统 */
		});
	}
}
