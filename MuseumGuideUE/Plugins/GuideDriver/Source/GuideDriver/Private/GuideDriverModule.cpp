/* GuideDriver 模块实现
 * ---------------------------------------------------------------------------
 * 运行期只做两件事：
 *   1. 注册模块本身
 *   2. 打印一条开工日志，方便在 Output Log 里确认插件真的被加载了
 *      （而不是"配置写了但没生效"）
 * -------------------------------------------------------------------------- */

#include "Modules/ModuleManager.h"
#include "Modules/ModuleInterface.h"

DEFINE_LOG_CATEGORY_STATIC(LogGuideDriverModule, Log, All);

class FGuideDriverModule : public IModuleInterface
{
public:
	virtual void StartupModule() override
	{
		UE_LOG(LogGuideDriverModule, Log,
			TEXT("[GuideDriver] 插件已加载。驱动协议 v1 就绪 —— 在 GameInstance 上取 UGuideDriverSubsystem 后调用 Connect() 接入指令网关。"));
	}

	virtual void ShutdownModule() override
	{
		UE_LOG(LogGuideDriverModule, Log, TEXT("[GuideDriver] 插件已卸载。"));
	}
};

IMPLEMENT_MODULE(FGuideDriverModule, GuideDriver)
