/* GuideCore 模块：纯 C++ 协议核心，不依赖任何 UE 模块 */
using UnrealBuildTool;

public class GuideCore : ModuleRules
{
	public GuideCore(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;

		PublicIncludePaths.Add(ModuleDirectory);

		PublicDependencyModuleNames.AddRange(new string[]
		{
			"Core"
		});
	}
}
