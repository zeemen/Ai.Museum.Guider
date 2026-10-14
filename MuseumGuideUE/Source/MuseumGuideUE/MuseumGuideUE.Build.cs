// MuseumGuideUE 工程主模块：只承载工程级胶水代码。
// 导览数字人的全部驱动逻辑在 Plugins/GuideDriver（GuideCore + GuideDriver）。

using UnrealBuildTool;

public class MuseumGuideUE : ModuleRules
{
	public MuseumGuideUE(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;

		/* 本模块既有 Public/Private 子目录，也有直接放在模块根目录的头文件
		 *（MuseumGuideUE.h）。一旦存在 Public/Private，UBT 就不再自动把模块根
		 * 目录加入包含路径，所以这里显式补上 —— 官方 C++ 模板也是这么做的。 */
		PublicIncludePaths.Add(ModuleDirectory);

		PublicDependencyModuleNames.AddRange(new string[]
		{
			"Core",
			"CoreUObject",
			"Engine",
			"InputCore",
			"UMG",
			"Slate",
			"SlateCore",
			"Projects",       /* IPluginManager：自检 commandlet 里查插件挂载状态 */
			"GuideCore",      /* 协议核心（纯 C++，可独立单测） */
			"GuideDriver"     /* 驱动协议的 UE 适配层 */
		});

		PrivateDependencyModuleNames.AddRange(new string[] { });
	}
}
