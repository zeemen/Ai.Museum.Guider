using UnrealBuildTool;
public class MuseumRealtime : ModuleRules
{
    public MuseumRealtime(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        PublicDependencyModuleNames.AddRange(new string[] { "Core", "CoreUObject", "Engine" });
        PrivateDependencyModuleNames.AddRange(new string[] { "WebSockets", "Json" });
    }
}
