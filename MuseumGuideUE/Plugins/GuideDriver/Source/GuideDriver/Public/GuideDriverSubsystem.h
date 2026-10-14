/* ==========================================================================
 * GuideDriverSubsystem —— 驱动协议 v1 UE 适配层
 * --------------------------------------------------------------------------
 * 职责（不含任何游戏逻辑）：
 *   1. 连接指令网关（ws://…，即 app-server 的 WebSocket 通道）
 *   2. 收指令 → GuideCore 校验 + 去重 → 按类型分发（表情/动作/视线/语音）
 *   3. speak：按音素时间轴逐帧驱动 MetaHuman 面部（形态键或动画曲线）
 *   4. 回执：ack(ok/error/playing/done)，与网关 mockAck 语义一致
 *
 * 蓝图侧只需：
 *   - GameInstance 上自动挂本 Subsystem，调用 Connect()
 *   - 把 MetaHuman 的脸部 SkeletalMeshComponent 注册进来（RegisterFaceTarget）
 *   - 绑定 OnGesture/OnGaze/OnMood 委托做动作与视线表现
 *
 * 关于"驱动方式"（重要）：
 *   不同的写实数字人资产，面部控制通道不一样：
 *     - 传统 MetaHuman（形态键版）：脸部网格带 ARKit 命名的 Morph Target
 *     - 新版 MetaHuman / 自定义 Rig：面部通过动画曲线（Anim Curve）驱动
 *   本适配层两条通道都支持（DriveTarget 可切），并且提供 DiagnoseFaceTarget()
 *   把资产里**真实存在**的名字列出来、算出与协议名字的匹配率 ——
 *   不靠猜命名，用实测数据决定用哪条通道、要不要配别名表。
 * ========================================================================== */
#pragma once

#include "CoreMinimal.h"
#include "GuideCore.h"   /* 协议核心：校验/门控/时间轴/混合，纯 C++ 可单测 */
#include "Subsystems/GameInstanceSubsystem.h"
#include "UObject/SoftObjectPath.h"
#include "GuideDriverSubsystem.generated.h"

class UAnimInstance;
class USkeletalMeshComponent;
class UGroomComponent;
class IWebSocket;

/* ---------------- 蓝图可见的委托 ---------------- */

DECLARE_DYNAMIC_MULTICAST_DELEGATE_FourParams(FGuideGestureSig, const FString&, GestureName, const FString&, AnimSeq, int32, DurationMs, int32, BlendInMs);
DECLARE_DYNAMIC_MULTICAST_DELEGATE_ThreeParams(FGuideGazeSig, float, X, float, Y, float, HeadTurnDeg);
DECLARE_DYNAMIC_MULTICAST_DELEGATE_TwoParams(FGuideMoodSig, const FString&, MoodName, float, Intensity);
DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FGuideControlSig, const FString&, Action);
DECLARE_DYNAMIC_MULTICAST_DELEGATE_TwoParams(FGuideSpeakSig, const FString&, SpeakId, const FString&, Text);
DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(FGuideLinkStateSig, const FString&, State);

/* ARKit 曲线名后缀映射：协议用 _L/_R，不同资产可能写成 Left/Right 或 _l/_r */
UENUM(BlueprintType)
enum class EGuideCurveSuffix : uint8
{
	AsIs_L_R     UMETA(DisplayName = "_L / _R（MetaHuman 默认）"),
	Left_Right   UMETA(DisplayName = "Left / Right"),
	lower_l_r    UMETA(DisplayName = "_l / _r")
};

/* 面部驱动通道 */
UENUM(BlueprintType)
enum class EGuideDriveTarget : uint8
{
	MorphTargets UMETA(DisplayName = "Morph Target（形态键，MetaHuman 常规）"),
	AnimCurves   UMETA(DisplayName = "Anim Curve（动画曲线）"),
	Both         UMETA(DisplayName = "两者都写（兼容期用）")
};

UCLASS(Config = Game)
class GUIDEDRIVER_API UGuideDriverSubsystem : public UGameInstanceSubsystem
{
	GENERATED_BODY()

public:
	virtual void Initialize(FSubsystemCollectionBase& Collection) override;
	virtual void Deinitialize() override;

	/* ---------- 连接 ---------- */
	UFUNCTION(BlueprintCallable, Category = "GuideDriver")
	void Connect(const FString& InUrl);

	UFUNCTION(BlueprintCallable, Category = "GuideDriver")
	void Disconnect();

	UFUNCTION(BlueprintPure, Category = "GuideDriver")
	bool IsLinked() const;

	/* 连接建立后自动发 control hello 握手 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GuideDriver")
	bool bHandshakeOnConnect = true;

	/* ---------- 调参 ---------- */

	/* 口型平滑系数（0~1，越大越跟手；Config 可由 ini 调） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideDriver", meta = (ClampMin = "0.05", ClampMax = "1.0"))
	float LipSmoothRate = 0.6f;

	/* 表情平滑系数（原 0.25@30Hz 约 0.4s 才到位，观感迟钝） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideDriver", meta = (ClampMin = "0.05", ClampMax = "1.0"))
	float ExpressionSmoothRate = 0.4f;

	/* 形态键名后缀映射 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GuideDriver")
	EGuideCurveSuffix CurveSuffix = EGuideCurveSuffix::AsIs_L_R;

	/* 面部驱动通道（先 DiagnoseFaceTarget 看匹配率，再决定） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GuideDriver")
	EGuideDriveTarget DriveTarget = EGuideDriveTarget::MorphTargets;

	/* ---------- 新版 MetaHuman（RigLogic）控制曲线驱动 ----------
	 * 实测结论：RigLogic 只吃 pose 曲线里的 DNA raw control 名（CTRL_expressions_*），
	 * 写形态键/OverrideCurveValue 都到不了它。开启后：
	 *   1) 把当前表情/口型翻译成 CTRL_expressions_* 曲线写进脸部 pose；
	 *   2) 脸部 SkeletalMesh 的 AnimClass 换成 UGuideFaceAnimInstance（原生产出
	 *      pose + 曲线），骨骼网格自带的 PostProcessAnimBP（含 RigLogic）照常运行。
	 * 关掉即回到"只写形态键"的老行为。 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideDriver|Face")
	bool bInjectRigLogicCurves = true;

	/* 是否把脸部的 AnimClass 接管为 UGuideFaceAnimInstance（见上） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideDriver|Face")
	bool bTakeOverFaceAnimClass = true;

	/* RigLogic 控制曲线名前缀（DNA raw control 名的 "<obj>_<attr>" 形式） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideDriver|Face")
	FString ControlCurvePrefix = TEXT("CTRL_expressions_");

	/* 每帧把实际下发的控制曲线打日志（调试用；仅前 N 帧） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideDriver|Diagnostics")
	int32 ControlCurveLogFrames = 0;

	/* ---------- 身体动作（语义手势） ----------
	 * 实测结论：工程与引擎里都**没有**语义手势动画资源（引擎只带 MetaHuman
	 * 骨架的走/跑/站立待机）。因此这里用原生 AnimInstance 程序化补上：
	 *   基础层：身体网格采样 MetaHuman 站立待机（同骨架，无需重定向）
	 *   手势层：按协议 gesture 指令叠加骨骼姿态（nod/shake/tilt/bow/wave/
	 *           present/think/listen/point/shrug 十个）
	 * 关掉即回到"只广播 OnGesture 委托、由蓝图自理"的老行为。 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideDriver|Body")
	bool bEnableBodyGestures = true;

	/* 是否把身体网格的 AnimClass 接管为 UGuideBodyAnimInstance（见上） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideDriver|Body")
	bool bTakeOverBodyAnimClass = true;

	/* 身体待机动画。留空 = 用引擎自带 MetaHuman 站立待机；
	 * 显式设成 "None" 则退回参考姿态 + 程序化微动。 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideDriver|Body")
	FSoftObjectPath BodyIdleAnimation;

	/* 手势过渡时长（毫秒）：协议 payload 未给时用这两个默认值 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideDriver|Body")
	int32 GestureBlendInMs = 180;

	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideDriver|Body")
	int32 GestureBlendOutMs = 260;

	/* ---------- 视线与头部朝向（协议 §4.5 gaze） ----------
	 *   x / y ∈ [-1,1]   驱动**眼球**：走已有的 RigLogic 控制曲线通道
	 *                    （ARKit eyeLookIn/Out/Up/Down → CTRL_expressions_eyeLook*），
	 *                    与表情、口型共用同一条到脸部的管线，无需动骨骼。
	 *   headTurn ∈ [-30,30] 驱动**头颈**：身体侧程序化骨骼旋转（头 55% / 颈 45%，
	 *                    脊椎少量跟随），协议建议按 0.6 缩放、弹簧平滑。 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideDriver|Gaze")
	bool bEnableGaze = true;

	/* 眼球曲线权重倍率：|x| 或 |y| = 1 时对应的 eyeLook 权重
	 *（1.0 = ARKit 满值，即眼球转到极限；0.8 更像自然注视） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideDriver|Gaze")
	float GazeEyeScale = 0.8f;

	/* headTurn 缩放（协议建议 0.6：MetaHuman 头颈转 30° 已经很夸张） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideDriver|Gaze")
	float GazeHeadTurnScale = 0.6f;

	/* 垂直视线附带的颈/头俯仰上限（度）：|y| = 1 时的俯仰量 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideDriver|Gaze")
	float GazePitchDeg = 4.f;

	/* 逐条别名覆盖：协议名 → 资产里的真实名字。
	 * 自检报告里匹配不上的条目，把真实名字填到这里即可，无需改代码。 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GuideDriver")
	TMap<FString, FString> CurveAliases;

	/* 每次注册目标时自动跑一次自检（结果写日志 + 存 DiagnosticReport） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "GuideDriver")
	bool bAutoDiagnoseOnRegister = true;

	/* ---------- 表现层注册 ---------- */

	/* 注册 MetaHuman 脸部网格（形态键/曲线写在这里） */
	UFUNCTION(BlueprintCallable, Category = "GuideDriver")
	void RegisterFaceTarget(USkeletalMeshComponent* FaceMesh);

	UFUNCTION(BlueprintCallable, Category = "GuideDriver")
	void UnregisterFaceTarget();

	/* 注册 MetaHuman 身体网格（语义手势写在这里） */
	UFUNCTION(BlueprintCallable, Category = "GuideDriver")
	void RegisterBodyTarget(USkeletalMeshComponent* BodyMesh);

	UFUNCTION(BlueprintCallable, Category = "GuideDriver")
	void UnregisterBodyTarget();

	/* ---------- 标签自动接线 ----------
	 * 免手写蓝图：开启后，每个世界初始化完成时扫描带 "GuideAutoWire" 标签
	 * 的 Actor，自动 Connect(AutoWireUrl) + RegisterFaceTarget(其脸部网格)。
	 * 地图里给导览员蓝图实例打个 Tag 即可，无需任何事件图表节点。 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideDriver|AutoWire")
	bool bAutoWireFromTags = true;

	/* 自动接线使用的网关地址（可在 DefaultGame.ini [GuideDriver] 覆盖） */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideDriver|AutoWire")
	FString AutoWireUrl = TEXT("ws://127.0.0.1:8890/");

	/* 自动接线识别的脸部组件名/网格路径关键词 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideDriver|AutoWire")
	FString AutoWireFaceKeyword = TEXT("Face");

	/* ---------- 展台固定机位（kiosk） ----------
	 * 地图里放一台打 "GuideCamera" 标签的 CameraActor，游戏运行时
	 * 自动把玩家视图锁定到它并禁用键鼠输入 —— 避免"鼠标一动视角就飞"，
	 * 对不懂 Unreal 的演示者友好。没有该标签相机时完全不干预。 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideDriver|AutoWire")
	bool bAutoKioskCamera = true;

	/* 隔离诊断（临时）：自动接线后隐藏名字等于该值的角色组件
	 *（如 "Body" / "Face" / "SkeletalMesh"），定位 -game 异常几何用，留空不生效。 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideDriver|Diagnostics")
	FString IsoComponent = TEXT("");

	/* 毛发跟随修复：常驻低频巡检，把被 MetaHuman 蓝图后期挪走的
	 * GroomComponent 重新挂回 Face（KeepWorld），保证 bow/转头等
	 * 头部运动时发丝刚性跟随。关掉可回到引擎默认行为。 */
	UPROPERTY(EditAnywhere, BlueprintReadWrite, Config, Category = "GuideDriver|AutoWire")
	bool bFixGroomFollow = true;

	/* 自检：列出资产真实的名字，报告协议名匹配率与缺失项。
	 * 不驱动任何东西，纯只读 —— 用于接入前确认命名方案。 */
	UFUNCTION(BlueprintCallable, Category = "GuideDriver|Diagnostics")
	void DiagnoseFaceTarget();

	/* 最近一次自检报告（可直接丢到 UMG 上显示） */
	UPROPERTY(BlueprintReadOnly, Category = "GuideDriver|Diagnostics")
	FString DiagnosticReport;

	UPROPERTY(BlueprintReadOnly, Category = "GuideDriver|Diagnostics")
	int32 LastDiagnoseMatched = 0;

	UPROPERTY(BlueprintReadOnly, Category = "GuideDriver|Diagnostics")
	int32 LastDiagnoseTotal = 0;

	/* ---------------- 静态自检 ----------------
	 * 不依赖 GameInstance，因此可以在 commandlet / 启动期直接调用。
	 * 校验内容：
	 *   1. GuideDriver → GuideCore 的跨模块符号链接是否真的可用（运行期）
	 *   2. 协议常量与三张语义表（15 viseme / 10 gesture / 10 mood）是否完整
	 *   3. WebSockets 模块是否可用（指令通道依赖它）
	 *   4. 指令校验、语音门控、序号去重的语义是否与协议文档一致
	 * 返回多行可读报告；bAllOk 表示是否全部通过。 */
	static FString RunSelfTest(bool& bAllOk);

	/* ---------- 蓝图绑定的事件 ---------- */

	/* 语义动作：蓝图里按 AnimSeq 播 Animation Montage / Sequence */
	UPROPERTY(BlueprintAssignable, Category = "GuideDriver")
	FGuideGestureSig OnGesture;

	/* 视线：x/y ∈ [-1,1]，HeadTurnDeg ∈ [-30,30] */
	UPROPERTY(BlueprintAssignable, Category = "GuideDriver")
	FGuideGazeSig OnGaze;

	/* 情绪包：蓝图可叠加姿态/光效等 */
	UPROPERTY(BlueprintAssignable, Category = "GuideDriver")
	FGuideMoodSig OnMood;

	/* 会话控制：hello / greet / standby / interrupt / reset */
	UPROPERTY(BlueprintAssignable, Category = "GuideDriver")
	FGuideControlSig OnControl;

	/* 说话开始/结束（蓝图可用于镜头、字幕、灯光联动） */
	UPROPERTY(BlueprintAssignable, Category = "GuideDriver")
	FGuideSpeakSig OnSpeakStart;

	UPROPERTY(BlueprintAssignable, Category = "GuideDriver")
	FGuideSpeakSig OnSpeakEnd;

	/* 链路状态：connected / closed / error */
	UPROPERTY(BlueprintAssignable, Category = "GuideDriver")
	FGuideLinkStateSig OnLinkState;

private:
	void HandleMessage(const FString& Message);
	bool Dispatch(const guide::JsonValue& Msg);
	void SendAck(const FString& CmdId, const TCHAR* Key, const TCHAR* Value);
	void SendAckPayload(const FString& CmdId, const FString& PayloadJson);
	void SendHello();
	void SendText(const FString& Text);

	/* 标签自动接线 */
	void HandleWorldInit(UWorld* World, const UWorld::InitializationValues IVS);
	void AutoWireWorld(TWeakObjectPtr<UWorld> WorldPtr);
	USkeletalMeshComponent* FindFaceMeshOn(AActor* Owner) const;
	void ApplyKioskCamera(TWeakObjectPtr<UWorld> WorldPtr);

	/* 展台机位重试（PlayerController 在世界初始化后几帧才就绪） */
	int32 KioskRetriesLeft = 0;

	/* 表情/口型组合与平滑，由 TickSpeak 每帧执行 */
	void StartSpeakClock();
	void StopSpeakClock();
	void TickSpeak();

	/* 协议名 → 资产真实名（先查 CurveAliases，再套后缀规则） */
	FString MapCurveName(const FString& ProtocolName) const;

	/* ---------- 自动别名（UE 5.8 新版 MetaHuman 命名实测适配） ----------
	 * 新构建的脸部资产形态键是 "head_lod0_mesh__brow_down_L" 这类
	 * 网格前缀 + 内部命名，与 ARKit 标准名完全不同。这里做两级适配：
	 *   1. 规范化精确匹配：小写、去下划线、去网格前缀（取 "__" 之后）
	 *   2. 内置语义表：新版 MetaHuman 内部命名与 ARKit 的实测对应
	 * 一个协议名可对应多个资产形态键（如 browInnerUp 同时驱动左右眉）。 */
	TArray<FString> ResolveCurveTargets(const FString& ProtocolName) const;
	void BuildAssetNameIndex() const;
	static FString NormCurveName(const FString& RawName);
	static const TMap<FString, FString>& GetBuiltinSemanticAliases();

	/* ---------- ARKit 协议名 → RigLogic 控制曲线名（CTRL_expressions_*） ----------
	 * 与上面的形态键映射是两套东西：
	 *   - 形态键名 = RigLogic 的**输出**（head_lod0_mesh__jaw_open）
	 *   - 控制曲线名 = RigLogic 的**输入**（CTRL_expressions_jawOpen）
	 * 只有后者能真正驱动脸。 */
	TArray<FString> ResolveControlCurveTargets(const FString& ProtocolName) const;
	static const TMap<FString, FString>& GetBuiltinControlAliases();

	/* 把一帧曲线翻译成控制曲线并下发给 RigLogic（pose 曲线 + PP 实例备份） */
	void ApplyControlCurves(const guide::CurveMap& Curves);
	/* 已上报过的"无控制曲线映射"协议名（日志节流） */
	mutable TSet<FString> ReportedNoControl;
	int32 ControlCurveLogBudget = 0;

	/* 把一帧曲线写进面部目标 */
	void ApplyFace(const guide::CurveMap& Curves);	/* 协议会用到的全部 ARKit 名字（由 viseme/mood 表反推，作为自检基准） */
	static TArray<FString> CollectProtocolCurveNames();

	/* 注册目标时缓存的资产形态键/曲线名清单与规范化索引 */
	mutable TArray<FString> CachedAssetNames;
	mutable TMap<FString, TArray<FString>> NormIndex;      /* 规范化名 → 资产原名列表 */
	mutable TMap<FString, TArray<FString>> ResolvedCache;  /* 协议名 → 目标列表（含未命中的空项） */

	TSharedPtr<IWebSocket> Socket;
	FString Url;

	/* GuideCore 状态 */
	guide::SeqGate SeqGate;
	guide::SpeechGate SpeechGate;
	guide::VisemeTimeline VisemeTimeline;
	guide::CurveSmoother LipSmoother;
	guide::CurveSmoother ExprSmoother;

	/* 表情：mood/expression 设定目标，逐帧向目标趋近 */
	guide::CurveMap BaseExpression;
	guide::CurveMap SmoothedExpr;
	/* 口型：平滑后的最终输出（写形态键的就是这份） */
	guide::CurveMap CurrentFace;

	/* 视线（眼球）：gaze 指令设定的 eyeLook 曲线，与表情/口型同帧合成后下发 */
	guide::CurveMap BaseGaze;
	guide::CurveMap SmoothedGaze;
	guide::CurveSmoother GazeSmoother;

	/* speak 时间轴时钟 */
	double SpeakStartRealSec = 0.0;
	int SpeakDurationMs = 0;
	FString ActiveSpeakId;
	/* 面部时钟：常驻驱动（说话中 = bSpeakingActive）。
	 * mood/expression 不经过 speak，也要靠此时钟才能写进脸部。 */
	bool bSpeakClockRunning = false;
	bool bSpeakingActive = false;
	FTimerHandle SpeakTimerHandle;

	/* 指令网关自动重连（连接失败/意外断开时每 5 秒重试） */
	FTimerHandle ConnectRetryHandle;
	bool bManualDisconnect = false;
	void ScheduleReconnect();

	/* 临时诊断（定位 -game 巨型球体）：接线后延时 dump 全世界演员与图元组件 */
	FTimerHandle DumpSceneHandle;
	void DumpSceneDiag();

	/* 毛发跟随修复（bFixGroomFollow）：由 TickSpeak 低频调用（约每秒一次）。
	 * 背景：MetaHuman 蓝图在 BeginPlay/Tick 阶段会把 groom 从 Face 上
	 * 挪走（启动 frame[0] 检查时还是正确的），导致 bow/转头时发丝
	 * 冻结在身体空间。这里持续把它们拉回 Face（KeepWorld）。
	 * GroomsLogged = 已打印过重挂日志的 groom（每组件只打一次）。 */
	void EnsureGroomsFollowFace();
	int32 GroomFixTickCounter = 0;
	TSet<FName> GroomsLogged;
	int32 FaceAttachLogCount = 0;

	/* 毛发跟随修复（组件级，最终方案）：
	 * 实证 groom binding 的骨骼蒙皮在 -game 下未生效（组件位移发丝跟随、
	 * 骨骼运动发丝不动），发丝实际是 groom 组件空间的刚体。因此让
	 * 全部 GroomComponent 的世界变换每帧跟踪 Body 的 head 骨骼：
	 *   SetupGroomHeadRelay  —— 首次巡检时记录 head→groom 的相对变换
	 *   TickGroomHeadRelay   —— 每帧（30Hz）按 head 骨骼重设世界变换
	 * 头发由此刚性跟随头部（idle 摇摆/鞠躬/转头全覆盖）。 */
	struct FGroomHeadRelay
	{
		TWeakObjectPtr<UGroomComponent> Groom;
		FTransform HeadToGroom; /* head 骨骼空间 → groom 组件空间 */
	};
	void SetupGroomHeadRelay();
	void TickGroomHeadRelay();
	TArray<FGroomHeadRelay> GroomRelays;
	bool bGroomRelayReady = false;
	/* 挂载时机控制：等 head 骨骼进入稳定待机再 KeepWorld 捕获，
	 * 避免把 A-pose → 待机混合中的姿态固化成偏移。 */
	int32 GroomInspectCount = 0;
	int32 HeadStableCount = 0;
	bool bHasLastHeadForSetup = false;
	FVector LastHeadForSetup = FVector::ZeroVector;
	int32 RelayDiagCounter = 0;

	/* 脸部目标 */
	TWeakObjectPtr<USkeletalMeshComponent> FaceTarget;

	/* ---------- 身体动作（手势） ---------- */
	/* 把语义手势下发给身体 AnimInstance（bEnableBodyGestures 关时为空操作） */
	void TriggerBodyGesture(const FString& GestureName, int32 DurationMs, int32 BlendInMs, int32 BlendOutMs);
	/* 清空当前手势（reset / standby / interrupt 用） */
	void ClearBodyGesture();

	/* ---------- 视线与头部朝向（协议 §4.5 gaze） ----------
	 * 眼球走 RigLogic 控制曲线（与表情/口型合成后一起下发），
	 * 头颈推给身体 AnimInstance 的弹簧层。 */
	void ApplyGaze(float X, float Y, float HeadTurnDeg);
	/* 视线回中（interrupt / standby / reset 用） */
	void ClearGaze();

	/* 身体目标 */
	TWeakObjectPtr<USkeletalMeshComponent> BodyTarget;
	/* 已打印过"手势未实现"的名字，避免刷屏 */
	TSet<FString> ReportedNoGesture;

	/* 当前待回执的 speak 指令 id（done 用） */
	FString PendingSpeakAckId;

	/* 写目标时统计的"资产里不存在"的名字（每帧去重，仅用于日志节流） */
	TSet<FName> ReportedMissing;

	/* 说明：speak.audioUrl 的 UE 端播放留待接入真实云端 TTS 后实现
	 *（当前本地 TTS 只产出口型时间轴，浏览器端有音频兜底）。 */
};
