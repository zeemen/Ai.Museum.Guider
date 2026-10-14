/* 展馆数字人 UE 侧自检 Commandlet
 * ---------------------------------------------------------------------------
 * 用途：在**引擎进程内**验证 GuideDriver 插件真的被加载、且与 GuideCore
 *       之间的跨模块符号链接在运行期可用。这是"编译通过"之外的独立证据。
 *
 * 运行方式：
 *   "<引擎>/Engine/Binaries/Mac/UnrealEditor-Cmd" "<工程>/MuseumGuideUE.uproject" \
 *       -run=GuideSelfTest -unattended -nullrhi -nosplash -nopause -stdout
 *   退出码 0 = 全部通过，1 = 有失败项。
 * -------------------------------------------------------------------------- */

#pragma once

#include "CoreMinimal.h"
#include "Commandlets/Commandlet.h"
#include "GuideSelfTestCommandlet.generated.h"

UCLASS()
class UGuideSelfTestCommandlet : public UCommandlet
{
	GENERATED_BODY()

public:
	UGuideSelfTestCommandlet();

	virtual int32 Main(const FString& Params) override;
};
