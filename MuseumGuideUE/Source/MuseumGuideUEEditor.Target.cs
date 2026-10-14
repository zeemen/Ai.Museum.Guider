// MuseumGuideUE —— 编辑器目标（编译 GuideDriver 插件时实际走这个目标）

using UnrealBuildTool;
using System.Collections.Generic;

public class MuseumGuideUEEditorTarget : TargetRules
{
	public MuseumGuideUEEditorTarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Editor;
		DefaultBuildSettings = BuildSettingsVersion.V7;
		IncludeOrderVersion = EngineIncludeOrderVersion.Unreal5_8;
		ExtraModuleNames.Add("MuseumGuideUE");
	}
}
