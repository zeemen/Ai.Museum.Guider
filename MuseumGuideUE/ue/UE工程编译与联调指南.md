# UE 工程编译与联调指南（MuseumGuideUE + GuideDriver）

> 适用：UE 5.8 · MetaHuman · 像素流 Pixel Streaming · 驱动协议 v1
> 关联文档：`guide-agent/ue/驱动协议-v1.md`（协议契约）、`guide-agent/ue/MetaHuman映射表.md`（viseme→ARKit 全表）、`guide-agent/ue/UE侧实现手册.md`（设计说明）

---

## 1. 本机现状（2026-10-07 复核，引擎已装）

| 组件 | 状态 |
|---|---|
| Epic Games Launcher | ✅ 已安装（`/Applications/Epic Games Launcher.app`） |
| UE 5.8 引擎本体 | ✅ **已安装**，位于 `/Users/zeemenzhou/UnrealEngine/UE_5.8`（**非** `/Users/Shared/Epic Games/`） |
| MuseumGuideUE 工程 | ✅ 已转为 C++ 工程，三模块编译通过 |
| GuideCore 协议核心 | ✅ 88/88 单测通过（A/B 双验证） |
| GuideDriver 插件 | ✅ 编译通过，引擎内自检 **全部通过** |
| MetaHuman Creator Core Data | ⚠️ **未安装** → MetaHuman 处于"limited features"，人物写实度不足 |

### 1.1 引擎路径的确认方式

引擎不在默认位置，用 UE 自己的注册表文件确认，不要靠猜：

```bash
cat ~/Library/Application\ Support/Epic/UnrealEngine/Install.ini
# [Installations]
# DF370A0C-...=/Users/zeemenzhou/UnrealEngine/UE_5.8
```

本机版本信息：Changelist `58210709`，构建标识 `++UE5+Release-5.8`，装量约 43 GB。
这是**已编译的二进制版（Installed Build）**：`Engine/Build/InstalledBuild.txt` 存在，
引擎模块已预编译进 `UnrealEditor`，UBT 只会编译*工程侧*模块。

### 1.2 ⚠️ 唯一待办：装 MetaHuman Creator Core Data

引擎内自检日志里有这条警告：

```
LogMetaHumanCharacterEditor: Warning: MetaHuman Optional Content folder not found.
MetaHuman Creator plugin initialized with limited features.
```

原因：`MetaHumanCharacterEditorModule.cpp` 的 `IsOptionalMetaHumanContentInstalled()`
要求下列目录同时存在，而本机磁盘上确实**不存在**：

```
Engine/Plugins/MetaHuman/MetaHumanCharacter/Content/Optional/
├── TextureSynthesis/     # 3 个文件（高精度皮肤/面部纹理的 ML 模型）
└── BodyTextures/         # 70 个文件（身体皮肤纹理）
```

**修复（无需重装引擎，约 2 分钟）：**

> Epic Games Launcher → 库(Library) → UE 5.8 版本卡片右下角 **选项(Options)**
> → 勾选 **"MetaHuman Creator Core Data"** → 应用(Apply)

这一步直接决定"人物形象是否达标"，是本轮最关键的待办。

---

## 2. 工程结构（已编译通过）

```
MuseumGuideUE/
├── MuseumGuideUE.uproject          # 已注册 Modules（关键！）与 GuideDriver/PixelStreaming 插件
├── Config/DefaultEngine.ini        # 已加像素流与渲染质量基础配置
├── Source/                         # ★ C++ 工程侧（本轮新增）
│   ├── MuseumGuideUE.Target.cs
│   ├── MuseumGuideUEEditor.Target.cs
│   └── MuseumGuideUE/
│       ├── MuseumGuideUE.Build.cs
│       ├── MuseumGuideUE.h/.cpp    # IMPLEMENT_PRIMARY_GAME_MODULE
│       ├── Public/GuideSelfTestCommandlet.h
│       └── Private/GuideSelfTestCommandlet.cpp   # 引擎内自检入口
└── Plugins/GuideDriver/
    ├── GuideDriver.uplugin
    └── Source/
        ├── GuideCore/              # ★ 纯 C++17 协议核心，零 UE 依赖
        │   ├── GuideCore.h/.cpp    #   JSON解析/校验/语音门控/口型时间轴/ARKit混合
        │   ├── GuideCore.Test.cpp  #   88 项单元测试（仅 standalone 编译）
        │   ├── GuideCoreModule.cpp #   IMPLEMENT_MODULE
        │   └── build_tests.sh      #   sh build_tests.sh && ./guide_core_tests
        └── GuideDriver/            # UE 适配层（只做接线，无逻辑）
            ├── GuideDriver.Build.cs
            ├── Public/GuideDriverSubsystem.h
            └── Private/GuideDriverSubsystem.cpp
```

**设计原则**：所有协议逻辑在 GuideCore（可独立编译测试），UE 层只负责
WebSocket 收发、形态键写入和蓝图委托广播。协议表改动时只需同步
`GuideCore.cpp` 的数据表与 `guide-agent/assets/js/protocol.js`。

### 2.1 三个必须踩过的坑（已在代码里修好，改结构时别回退）

| 坑 | 症状 | 解法 |
|---|---|---|
| `.uproject` 缺 `Modules` 段 | 模块编译成功但引擎**从不加载**；commandlet 报 "looked like a commandlet, but we could not find the class" | 补 `Modules` 数组（见 §2.2） |
| GuideCore 跨模块符号未导出 | `Undefined symbols: guide::...`；`nm -gU` 只看到 `_ThisIsAnUnrealEngineModule` | 加 `GUIDECORE_API` 宏（带 `#ifndef` 兜底） |
| 模块根目录有 `Public/`+`Private/` | `'MuseumGuideUE.h' file not found` | `Build.cs` 里显式 `PublicIncludePaths.Add(ModuleDirectory)` |

另有一个 C++ 语言级坑：成员变量与类型同名（`guide::SeqGate SeqGate;`）会在
成员函数内**隐藏类名**，导致 `SeqGate Gate;` 报 "must use 'class' tag"。
写法上必须限定 `guide::SeqGate Gate;`。

### 2.2 `.uproject` 的关键片段

```json
"Modules": [
  {
    "Name": "MuseumGuideUE",
    "Type": "Runtime",
    "LoadingPhase": "Default",
    "AdditionalDependencies": ["Engine", "CoreUObject", "GuideDriver"]
  }
]
```

---

## 3. 编译与自测（本机已实跑通过）

引擎路径统一用变量，避免 shell 转义踩坑：

```bash
UE=/Users/zeemenzhou/UnrealEngine/UE_5.8
PROJ=/Users/zeemenzhou/App_develop/RT-3D-DigitialHuman/MuseumGuideUE

# 1) 协议核心单测（无需引擎，独立 clang++ 编译）
cd "$PROJ/Plugins/GuideDriver/Source/GuideCore"
sh build_tests.sh && ./guide_core_tests      # 期望：88/88 passed

# 2) 编译工程三模块（GuideCore + GuideDriver + MuseumGuideUE）
"$UE/Engine/Build/BatchFiles/Mac/Build.sh" MuseumGuideUEEditor Mac Development \
  -project="$PROJ/MuseumGuideUE.uproject" -waitmutex
# 产物：
#   Plugins/GuideDriver/Binaries/Mac/libUnrealEditor-GuideCore-0006.dylib
#   Plugins/GuideDriver/Binaries/Mac/libUnrealEditor-GuideDriver-0006.dylib
#   Binaries/Mac/libUnrealEditor-MuseumGuideUE-0006.dylib
#   （版本号会随增量编译递增，以 UnrealEditor.modules 里登记的为准）

# 3) 引擎内自检（headless commandlet，约 25 秒）
"$UE/Engine/Binaries/Mac/UnrealEditor-Cmd" "$PROJ/MuseumGuideUE.uproject" \
  -run=GuideSelfTest -unattended -nullrhi -nosplash -nopause -stdout
# 期望结尾：结果：全部通过（失败 0 项）
```

> **沙箱提示**：headless 编辑器在受限沙箱里会卡在 DDC/ZenServer 且 `ps` 被禁用。
> 必须放开沙箱（`dangerouslyDisableSandbox`）才能正常跑完。

**自检覆盖项**（`UGuideDriverSubsystem::RunSelfTest`）：

```
插件已挂载 / GuideCore+GuideDriver 模块已加载
json_parse 正反例 / validate 放行合法·拦截非法 type
VISEME 15 项 · GESTURE 10 项 · MOOD 10 项 表完整性
seq 语义：递增通过 / 重复丢弃 / 0 恒通过
speak 门控：同 id 重发忽略 / 新 id 打断替换
每个非 sil viseme 都有 ARKit 权重表
WebSockets 模块可用
```

### 3.1 ABI 交叉验证（可选，用于排查链接问题）

`Plugins/GuideDriver/Tools/abi_probe.cpp` 是一个**不依赖引擎**的独立程序，
直接链接 UE 产出的 `libUnrealEditor-GuideCore-*.dylib`，验证导出符号在
真实二进制里可用。放在 `Tools/`（而非 `Source/`）是为了 UBT 不会去编译它。

### 3.2 协议一致性验收（18 项，UE 接入前的基线）

```bash
cd ../guide-agent
node tools/test-protocol-conformance.js ws://127.0.0.1:8099/
```

---

## 4. 蓝图接线（最小可用，约 10 分钟）

1. 打开 `MH_MuseumGuide` 蓝图（或承载它的 Character 蓝图）
2. `BeginPlay`：
   - `Get Game Instance Subsystem (GuideDriverSubsystem)` →
     `Connect("ws://<后端主机>:8080/")`
   - `RegisterFaceTarget(MetaHuman 脸部 SkeletalMeshComponent)`
3. 绑定委托：
   - `OnGesture(GestureName, AnimSeq, DurationMs, BlendInMs)` → 按 `AnimSeq`
     播放同名 Animation Montage（资源命名见 `MetaHuman映射表.md` 第四节）
   - `OnGaze(X, Y, HeadTurnDeg)` → Control Rig / LookAt 驱动头眼
   - `OnMood / OnSpeakStart / OnSpeakEnd` → 灯光、字幕、镜头联动（可选）
4. 形态键后缀：MetaHuman 脸部网格若是 `_L/_R` 命名保持默认
   `AsIs_L_R`；若是 `Left/Right` 改 `CurveSuffix` 枚举即可

**口型驱动无需任何蓝图**：speak 指令到达后，插件按音素时间轴自动写
ARKit 形态键（30fps 采样 + 50ms 交叉淡化 + 平滑），播完自动回 ack done。

---

## 5. MetaHuman 制作（对齐参考设定图）

### 5.0 前置条件：必须先装 MetaHuman Creator Core Data

见 §1.2。**没装之前，MetaHuman Creator 处于 "limited features" 模式**，
高精度皮肤纹理（TextureSynthesis）与身体纹理（BodyTextures）都生成不出来，
人物看起来就是"塑料脸"——这正是"人物形象不达标"的直接原因。

```
Epic Games Launcher → 库 → UE 5.8 卡片 → 选项(Options)
→ 勾选 "MetaHuman Creator Core Data" → 应用(Apply)
```

### 5.1 制作步骤

参考图：仓库根 `jimeng-2026-09-27-*.png`（正面/左右侧面头部特写 + 全身四视图）

1. 编辑器内打开 `/Game/Characters/MetaHumans/MH_MuseumGuide`
2. 进入 MetaHuman Creator（UE 5.8 已内置，需登录 Epic 账号）
3. 按参考图精修：东亚女性 · 自然黑短直发（bob）· 粉蓝马甲 + 白色立领衬衫
   · 胸牌 · 头戴麦克风；身高保持已验证的 168cm
4. 需要 Epic 云端处理（高精度纹理 + blendshape 面部绑定）——
   **必须先在交互式编辑器会话中登录 Epic 账号**（之前无人值守跑会话时
   报 `EOS_InvalidAuth` 就是这个原因）
5. 表情验收项（指南 §7 检查表）：neutral / smile / blink / greeting /
   explanation / listening / 15 viseme 口型逐一过

---

## 6. 像素流启动与对接

```
# 展厅主机（装 UE 的机器）上打包后启动：
./MuseumGuideUE.sh -PixelStreaming -PixelStreamingURL="ws://127.0.0.1:8888"
# 再启动信令服务器（引擎自带）：
UE_5.8/Engine/Source/Programs/PixelStreaming/Servers/SignallingWebServer
```

- 网页端 `guide-agent/config.js` → `renderer.ue`：
  - `player: 'epic'`（官方像素流前端库）
  - `signalingUrl: 'http://<展厅主机IP>:8888'`
  - 局域网展厅延迟 < 80ms；公网部署建议 8~12 Mbps 码率（DefaultEngine.ini 已预置）
- 指令通道：像素流的 DataChannel 与本插件 WebSocket 二选一；
  推荐统一走 WebSocket（`ws://<后端>/`，与 SVG/mock 渲染器同一条链路），
  已通过 18 项一致性测试，联调时可对照 `/ue-console/` 实时监视指令流

---

## 7. 验收清单

**已完成（本机实跑验证）**

- [x] GuideCore 单测通过 —— **88/88**（`sh build_tests.sh && ./guide_core_tests`）
- [x] 三个模块编译通过（GuideCore / GuideDriver / MuseumGuideUE）
- [x] 引擎内自检全部通过（`-run=GuideSelfTest`）
- [x] ABI 探针通过（外部程序链接 UE dylib，exit 0）
- [x] 修复协议契约 bug：`SeqGate::accept(seq<=0)` 应恒通过且不推进水位线

**待办（按优先级）**

- [ ] ⚠️ **装 MetaHuman Creator Core Data**（Epic Launcher → 库 → 选项）—— 人物写实度前提
- [ ] 交互式会话登录 Epic 账号 → MetaHuman Creator 按参考图精修 + 云端处理
- [ ] 协议一致性 18 项通过（`node tools/test-protocol-conformance.js`）
- [ ] 蓝图接线：`Connect("ws://<后端主机>:8080/")` + `RegisterFaceTarget(...)`
- [ ] UE 运行后 `/ue-console/`（或网关日志）显示 `hello` ack，
      capabilities 含 15 viseme / 10 gesture
- [ ] 网页提问一句话 → UE 端口型与动作正确、回 `playing`/`done`
- [ ] 观众说话打断 → `interrupt` → 250ms 内停口（ack interrupted:true）
- [ ] MetaHuman 十种 mood 表情切换自然，无表情叠加鬼脸
- [ ] 像素流画面在观众端浏览器可见且音画同步
