# Ai.Museum.Guider

博物馆 AI 数字导览员 —— 方案文档与源码仓库。

**当前技术路线（V3.2）**：2D 实时视频 + AIGC 虚拟形象（**非** UE MetaHuman 路线）。
形象来源为 AIGC 生成（不采集真人），口型引擎 SoulX-FlashHead / MuseTalk。
**算力不依赖 GPU 硬件**（裁决 34）：须能在普通 PAD、Mac 笔记本、RTX 4070 8G 上使用；
交付形态为**四档 DP-A/B/C/D**（见 `17`），4090 仅为可选加速。
UE/MetaHuman 相关内容为历史资产，已降级为「旗舰定制 SKU」，不再继续调优。

---

## 一、文档地图

### 主方案与技术规范

| 编号 | 文档 | 说明 |
|---|---|---|
| 01 | 展馆AI导览员_产品与技术方案_V3.2 | **方案权威文档**（取代 V3.1 / V3.0） |
| 02 | 博物馆 AI 数字导览员技术总纲 V2.0 | 技术总纲 |
| 03 | Museum Guide Agent Engine PRD V1.0 | Agent 引擎 PRD |
| 04 | Museum Context Protocol V1.0 | 上下文协议（含契约附录 A） |
| 05 | Museum Knowledge & Evidence Engine 技术规格 V1.0 | 知识层与证据引擎 |
| 06 | Museum Agent Skills & Tool API Specification V1.0 | Skills / Tool API（含契约附录 A） |
| 07 | MVP 产品与研发实施方案 V1.0 / 基于自然交互优先的研发计划 V2.0 | 实施方案（V2.0 为现役） |
| 08 | 基于 AI Coding 研发交付物清单 V1.0 | 交付物清单（D01–D12） |
| 09 | 开发任务总表 V1.0 | 任务总表 |

### 计划与执行（现役基线）

| 编号 | 文档 | 说明 |
|---|---|---|
| 10 | **开发路线与周期任务总表 V3.0** | **5 周冲刺基线**（含 §2 全部裁决、§6 过程门） |
| 11 / 13–16 | W1–W5 周执行计划（日 × 轨道 · 可派发清单） | 每周 24 个派发包，覆盖 B04 全部 120 个 Task |
| 12 | Golden Conversation Set 首版 V1.0 | 评测集（gc-v1.0：122 组 × 420 轮） |
| 17 | **算力架构与设备适配方案（低门槛 · 四档部署）V1.0** | **算力与设备门槛权威文档**（DP-A/B/C/D + 开发环境建议） |
| B01–B04 | 体验工程 / UX 技术规范 / 双主线 WBS / **5 周周计划总表** | B04 为 Task 编号块的**唯一权威来源** |

> **文档权威顺序**：任务编号以 `B04` §四 为准；周期与门槛以 `10` §2 裁决为准；**算力与设备门槛以 `17` 为准**；契约字段以 `museum-realtime/contracts/*.schema.json` 为准。

---

## 二、代码目录

| 目录 | 说明 |
|---|---|
| `museum-realtime/` | **契约先行骨架**（零依赖，Node ≥20）。7 份 JSON Schema、12 态 Turn 状态机、编排骨架、Mock 适配器、时延日志、Golden Set 校验（40 项测试） |
| `guide-agent/` | 驱动协议与网关（协议一致性测试 18 项） |
| `MuseumGuideUE/` | UE 工程（**历史资产**）。`Plugins/GuideDriver/` 为自研驱动插件，GuideCore 为纯 C++17 可独立单测 |
| `Ai-museum-Guider-GPT/` | 早期 GPT 版原型 |
| `RT3Dhuman-C/` | 早期 3D 数字人原型 |
| `D0技术验证/` | D0 验证执行计划与 AIGC 形象/素材生成规范 |
| `技术实现/` `产品描述/` `avatar/` | 技术选型调研、产品材料、形象素材台账 |

### 契约先行（改契约须知）

`museum-realtime/contracts/*.schema.json` 是**契约的唯一真相源**，文档层 `04` / `06` 的「附录 A」为同步副本，一致性由 `test/contract.test.js` 自动保证。改任一处必致两文档 + 一测试同时失配。

```bash
cd museum-realtime
node --test test/*.test.js      # 40 项：契约 + Golden Set
node src/r0-demo.js             # 骨架回放
```

---

## 三、未纳入版本库的内容

本目录原始体积 **31G**，其中约 30G 为 UE 构建产物。以下已在 `.gitignore` 中排除：

- **UE 构建产物**：`MuseumGuideUE/{Saved,Intermediate,Binaries,DerivedDataCache}/`（约 29G）
- **UE 二进制资产**：`MuseumGuideUE/Content/`（527M，含 135M 的 MetaHuman `uasset`）
- **3D 模型与工程文件**：`*.blend` / `*.blend1` / `*.glb` / `*.fbx` 等（`museum_host_realistic.blend` 等约 75M）
- **依赖与缓存**：`node_modules/`、`.venv/`、`.mypy_cache/`、`__pycache__/` 等
- **超大单文件**：`Ai数字人/*.pptx`（46M）

> 未纳入的资产如需交付，请走网盘 / Git LFS，勿直接提交。

---

## 四、当前硬阻塞

| # | 项 | 状态 |
|---|---|---|
| 1 | 商用 AIGC API 账号（百炼 Qwen Image、即梦 / 火山引擎） | ✅ **已就位** |
| 2 | ~~RTX 4090 工作站~~ | ✅ **已退出硬前提**（裁决 34）—— 只需**任一档**验证机：**4070 8G / Apple Silicon Mac / 普通 PAD**。4090 降为**可选加速** |
| 3 | 甲方 7 项决策 | ⛔ 待甲方 |
| 4 | 馆方资料交割（Golden Question Set 与锚点 `facts` 替换） | ⛔ 待甲方 |
| 5 | ASR / TTS 商用账号（骨架回放采集真实时延） | ⛔ 待开通 |

> **D0 技术验证**（3 日 · **三档并行**）：见 `D0技术验证/` —— 执行计划 **V1.2** + 启动包 + 作业指导书（Windows+WSL2 工程师版）+ T4 打点器 `tools/t4_timer.py`。
> **D0 仍是一票否决制**：**任一档通过**即该档可用；**三档全不通过**才触发路线回退评估（原「4090 不到位即回退」的 T1 条件已失效）。

---

## 五、合规提示

AI 生成内容须同时带**显式标识 + 隐式标识**，依据《人工智能生成合成内容标识办法》（2025-09-01 施行）与 GB 45438-2025。
