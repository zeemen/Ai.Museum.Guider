// MuseumGuideUE —— 展馆智能导览员 UE 侧工程（Game 目标）
// 说明：本工程原本是纯蓝图工程；为了让 Plugins/GuideDriver 的源码能够编译，
//       在此补上工程自身的 C++ 模块（这是 UE 的标准做法）。

using UnrealBuildTool;
using System.Collections.Generic;

public class MuseumGuideUETarget : TargetRules
{
	public MuseumGuideUETarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Game;
		DefaultBuildSettings = BuildSettingsVersion.V7;
		IncludeOrderVersion = EngineIncludeOrderVersion.Unreal5_8;
		ExtraModuleNames.Add("MuseumGuideUE");
	}
}
