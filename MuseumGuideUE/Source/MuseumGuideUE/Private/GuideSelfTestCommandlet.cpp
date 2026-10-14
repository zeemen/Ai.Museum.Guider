#include "GuideSelfTestCommandlet.h"

#include "MuseumGuideUE.h"
#include "GuideDriverSubsystem.h"

#include "Interfaces/IPluginManager.h"
#include "Misc/Paths.h"
#include "Modules/ModuleManager.h"
#include "Misc/EngineVersion.h"

UGuideSelfTestCommandlet::UGuideSelfTestCommandlet()
{
	IsClient = false;
	IsServer = false;
	IsEditor = true;
	LogToConsole = true;
}

int32 UGuideSelfTestCommandlet::Main(const FString& Params)
{
	UE_LOG(LogMuseumGuide, Display, TEXT(""));
	UE_LOG(LogMuseumGuide, Display, TEXT("========================================================"));
	UE_LOG(LogMuseumGuide, Display, TEXT("  展馆智能导览员 · UE 侧自检"));
	UE_LOG(LogMuseumGuide, Display, TEXT("  引擎：%s"), *FEngineVersion::Current().ToString());
	UE_LOG(LogMuseumGuide, Display, TEXT("========================================================"));

	bool bAllOk = true;

	/* ---------- 1. 插件是否被引擎识别 ---------- */
	const TSharedPtr<IPlugin> Plugin = IPluginManager::Get().FindPlugin(TEXT("GuideDriver"));
	if (!Plugin.IsValid())
	{
		UE_LOG(LogMuseumGuide, Error, TEXT("[FAIL] 引擎没有识别到 GuideDriver 插件"));
		UE_LOG(LogMuseumGuide, Error, TEXT("       检查 %s 里 Plugins 段是否启用，以及 Plugins/GuideDriver/GuideDriver.uplugin 是否存在"),
			*FPaths::ConvertRelativePathToFull(FPaths::ProjectDir() / TEXT("MuseumGuideUE.uproject")));
		return 1;
	}

	UE_LOG(LogMuseumGuide, Display, TEXT("[ OK ] 插件已挂载：%s"), *Plugin->GetBaseDir());
	UE_LOG(LogMuseumGuide, Display, TEXT("       名称=%s  版本=%s  启用=%s"),
		*Plugin->GetName(),
		*Plugin->GetDescriptor().VersionName,
		Plugin->IsEnabled() ? TEXT("是") : TEXT("否"));
	if (!Plugin->IsEnabled()) bAllOk = false;

	/* ---------- 2. 强制加载插件模块（验证 dylib 真的能载入） ---------- */
	const TCHAR* ModNames[] = { TEXT("GuideCore"), TEXT("GuideDriver") };
	for (const TCHAR* ModName : ModNames)
	{
		IModuleInterface* Mod = FModuleManager::Get().LoadModulePtr<IModuleInterface>(ModName);
		const bool bOk = (Mod != nullptr);
		if (!bOk) bAllOk = false;
		UE_LOG(LogMuseumGuide, Display, TEXT("[%s] 模块 %s 已加载"),
			bOk ? TEXT(" OK ") : TEXT("FAIL"), ModName);
	}

	/* 记录各模块 dylib 的实际落盘路径，便于确认加载的是哪一份产物 */
	for (const TCHAR* ModName : ModNames)
	{
		const FString Dylib = FModuleManager::Get().GetModuleFilename(FName(ModName));
		UE_LOG(LogMuseumGuide, Display, TEXT("       %s → %s"), ModName,
			Dylib.IsEmpty() ? TEXT("(未取得)") : *Dylib);
	}

	/* ---------- 3. 协议自检（跨模块调用 + 表完整性 + 门控语义） ---------- */
	const FString Report = UGuideDriverSubsystem::RunSelfTest(bAllOk);

	TArray<FString> ReportLines;
	Report.ParseIntoArrayLines(ReportLines, /*bCullEmpty*/ false);
	for (const FString& Line : ReportLines)
	{
		UE_LOG(LogMuseumGuide, Display, TEXT("  %s"), *Line);
	}

	/* ---------- 4. 结论 ---------- */
	UE_LOG(LogMuseumGuide, Display, TEXT("--------------------------------------------------------"));
	if (bAllOk)
	{
		UE_LOG(LogMuseumGuide, Display, TEXT("结论：UE 侧就绪。下一步 —— 在编辑器里把 GuideDriver 接上 MetaHuman。"));
		UE_LOG(LogMuseumGuide, Display, TEXT("--------------------------------------------------------"));
		return 0;
	}

	UE_LOG(LogMuseumGuide, Error, TEXT("结论：存在失败项，先修复再接入 MetaHuman。"));
	UE_LOG(LogMuseumGuide, Display, TEXT("--------------------------------------------------------"));
	return 1;
}
