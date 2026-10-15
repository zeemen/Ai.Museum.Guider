
## ⚠️ 项目当前路线（2026-10-15 修订，务必先读）

**数字人路线 = 「2D 实时视频 + AIGC 虚拟形象」+「算力不依赖 GPU 硬件」。**
- 方案权威文档：**`01.展馆AI导览员_产品与技术方案_V3.2.md`**（取代 V3.1 / V3.0）；D0 执行包在 `D0技术验证/`
- **算力与设备门槛权威文档：`17.算力架构与设备适配方案（低门槛·四档部署）V1.0.md`**
- 形象来源：**AIGC 生成（不采集真人）**；动作素材 = AIGC 生成/动作迁移 + 视频层状态机
- **算力：四档部署 DP-A/B/C/D**（**裁决 34**）——**产品不得依赖 GPU 硬件，尤其不得依赖 4090 类高端消费卡**；须在普通 PAD / Mac 笔记本 / RTX 4070 8G 上可用
  - **DP-A** 单机自足（x86 + NVIDIA **4070 8G 起**，**1 路**）｜**DP-B** 单机自足（**Apple Silicon Mac**，客户零采购）｜**DP-C** 瘦客户端 + 边缘服务端（**推荐主力**，终端零算力）｜**DP-D** 纯云
  - **旧「路径乙 = 4090 一机两用」已作废**；4090 降为**可选加速**（离线形象批量生产 / 基准对照），**不是任何一步的前置**
- 主力口型引擎：**SoulX-FlashHead Lite**（官方标注 **GPU 8G+ / 适配 RTX 4070 及以上**，峰值 5.8–6.4G → **8G 只够 1 路**）；**Apple Silicon 侧用 `mlx-community/MuseTalk-1.5-fp16`（MIT 可商用，M 系列 >25fps，峰值 ~7GB）**；编排参考 LiveTalking（Apache-2.0）
- 合规：AI 生成内容须显式+隐式标识（《标识办法》2025-09-01 + GB 45438-2025）
- **红线：体验门槛不因硬件降档而下调**（裁决 32 继续有效）—— **降档 ≠ 降标准**；每档必须明示体验差异；**DP-D 不得作为唯一交付形态**

### ★ 开发环境结论（2026-10-15，回答「是否在 Windows+NVIDIA 上开发更方便」）

**「有 NVIDIA 卡」= 方便；「在 Windows 上」≠ 方便** —— 两个命题必须拆开。
- `flash-attn`：**官方只发 Linux wheel**（Windows `pip install` 报 `No matching distribution found`；源码编译几乎不可行）→ 靠社区 wheel 或改用 PyTorch **SDPA**
- `SageAttention` 2.x：**恰好相反** —— Windows 有社区预编译 wheel（`woct0rdho/SageAttention`，含 sm89=4070）；Linux 要源码编译
- **⚠️ 静默陷阱**：`transformers` 在 `flash-attn` 未真装时**静默回退**到 eager/sdpa，**不报错**，慢 10–100 倍。装完必须 `from flash_attn import flash_attn_func` 验证
- **平台排序**：Ubuntu 22.04+NVIDIA ＞ **Windows+WSL2+NVIDIA**（当前方案，= Windows 驱动 + Linux 生态）＞ Windows 原生+NVIDIA ＞ macOS
- **★ 低档回归纪律（最重要）**：主力开发可用 NVIDIA，但**每周须在 Mac（DP-B）与 PAD（DP-C）各跑一遍回归**，否则会**系统性掩盖低档问题**
- **「开发方便」≠「产品约束」**：不要因为开发机是 NVIDIA，就把产品又绑回 GPU
- 大量工作与 GPU 无关：`museum-realtime/` 是零 GPU 依赖纯 JS；契约/编排/Golden Set/文档/CMS 在 Mac 上完全够用。GPU 只对「口型引擎实测」与「DP-C 服务端」必需

**下列 UE/MetaHuman 与 GuideDriver 的记录为历史资产**：UE 降级为「旗舰定制 SKU」，**不再投入继续调优**；GuideDriver 协议保留复用（作 Avatar Adapter 契约）。查阅时明确区分"历史技术备忘"与"当前路线"。

---

## 🔗 代码仓库（2026-10-14 建立）

**https://github.com/zeemen/Ai.Museum.Guider**（**私有**，默认分支 main）

- **本项目目录 `RT-3D-DigitialHuman/` 已独立成仓**（原本只是父仓库 `~/App_develop`（remote=`zeemen/wenli`）里的 untracked 子目录，0 tracked 文件）。父仓库 `.git/info/exclude` 已加 `RT-3D-DigitialHuman/` 做隔离，**勿把本项目并入 wenli**。
- 范围 = **文档 + 源码**：473 文件 / 5.1 MB（原始 31G）。`.gitignore` 排除 UE 构建产物（Saved 29G 等）、`MuseumGuideUE/Content`、3D 模型（blend/glb）、`node_modules`/`.venv`、>40M 单文件
- 未纳入的资产（UE Content、3D 模型、46M pptx）如需交付走**网盘 / Git LFS**
- ⚠️ `Ai-museum-Guider-GPT/museum-ai-guide/.git` 已改名为 **`.git.inactive`**（可逆）—— 它是 0 提交的嵌套仓库，不改名会被 git 记成 gitlink 而丢掉源码
- 日常同步：`cd RT-3D-DigitialHuman && git add -A && git commit -m "..." && git push`

---

## 🔧 D0 技术验证阶段（2026-10-15 改为**三档并行**）

**状态**：① 2026-10-14 用户确认 **商用 AIGC API 账号已就绪** → 裁决 31 条件达成；② **2026-10-15 用户决策「产品不得依赖 GPU 硬件」→ 裁决 34：4090 退出硬前提**，路径乙作废。
⚠️ **「资源就位」≠「D0 通过」**：D0 仍是**一票否决制**，但判定从「在 4090 上判」改为「**三档并行判**」。
**三档（任一档通过 → 该档可用；三档全不通过 → 才触发路线回退评估）**：
- **D0-A**：RTX **4070 8G**（Win+WSL2 或 Ubuntu）· **SoulX-FlashHead Lite**
- **D0-B**：**Apple Silicon Mac**（M 系列 ≥32G）· **MuseTalk-1.5 MLX**（**不走 CUDA**）
- **D0-C**：**瘦客户端链路**（D0-A 那台起服务端 + **普通 PAD** 浏览器）
- **D0-D**（可选）：引擎一致性对照（决定是否统一用 MuseTalk）
- **4090** = **可选加速**（离线形象批量生产 / 基准对照），**不是任何一步的前置**；一张卡都没有也能跑（形象生成走云 API + 云 GPU 按小时租）

**执行入口**：`D0技术验证/D0-启动包（执行清单·记录模板·许可尽调初步）V1.0.md`（245 行；含 D-1 + Day1–3 可勾选命令、T4 记录模板、许可尽调预填）。上位文档 = `D0技术验证/D0-验证执行计划.md`（V1.1，判定标准一字不改）。

**主力口型引擎 = SoulX-FlashHead**（Soul AI Lab / Soul App）
- 仓库 `github.com/Soul-AILab/SoulX-FlashHead`（⚠️ `seven-ocean/SoulX-FlashHead` 是 fork，非官方）；权重 HF `Soul-AILab/SoulX-FlashHead-1_3B`（含 `Model_Lite` / `Model_Pro` 子目录）；另需 `facebook/wav2vec2-base-960h`
- 1.3B 参数；**Lite 单卡 4090 = 96 FPS / 6.4G 显存 / 3 路并发**；Pro 版 4090 单卡 10.8 FPS、双卡 5090 可实时
- 环境：conda py3.10 + `torch==2.7.1`(cu128) + `flash_attn==2.8.0.post2` + `sageattention==2.2.0` + ffmpeg
- ⚠️ **`export HF_ENDPOINT=https://hf-mirror.com` 必须先设**（国内不设权重下载必卡死，D-1 最常见翻车点）

**★ 许可尽调结论（D0-5，商用前必看）**
- ✅ **SoulX-FlashHead 代码 = Apache License 2.0**（逐字核对官方 LICENSE 全文，无附加限制/无非商用/无地域限制）
- 🔴 **权重许可待确认** —— README 通篇未提 License 与商用授权，`Model_Pretrained` 写作 "for community research"
- 🔴 **上游传导待核** —— SoulX 基于 **Wan2.1**（base model），Lite 版 **VAE 来自 LTX-Video**；**许可链式传导**，最易忽略
- ✅ **Qwen Image 走百炼 API** → 合成内容知识产权归用户（《百炼服务协议》§7.5）
- ❌ **Qwen Image 开源权重版 = Qwen Research License（仅非商用）** → **必须走 API，不得自部署权重**
- ⚠️ **即梦** → 火山引擎《即梦AI服务专用条款》§3.5 生成内容权属归用户自行维护；**个人免费账户不适用商用**，须企业版/API
- ❌ Wav2Lip 系确认禁用（仅研究/非商用）
- **最低成本动作**：Day 1 发 SoulX 商用确认邮件（`yutan@soulapp.cn` / `qiaoqian@soulapp.cn` / `zhouke@soulapp.cn` / `liusiyuan@soulapp.cn`）

**D0 时间盒（V1.2）**：D-1 三档机器就绪 → Day1 **D0-A 与 D0-B 并行**打通 + AIGC 定妆照（**走云 API，不需本地卡**）→ Day2 **T4 延迟（P50/P95，两档分记；目标 ≤300ms / 不可逾 500ms）+ 形象一致性** → Day3 **档位判定 + D0-C 瘦客户端实测 + D0-D 对照** + 素材标识合规 + 许可尽调 + 结论评审。
**判定项**：**D0-A/B/C/D（档位判定）** + D0-2 形象一致性 / D0-4 素材与标识合规 / D0-5 许可尽调。
**D0 交付物**：`D0技术验证/` 下 —— 执行计划 **V1.2** ｜启动包 **V1.1**｜作业指导书（Windows+WSL2 工程师版 **V1.1**，覆盖 D0-A 档）｜`tools/t4_timer.py`（T4 打点器，已自检）｜`AIGC形象与素材生成规范.md`

## 📚 文档体系与任务索引（2026-10-13 定稿）

**六层结构**：第0层路线裁决 `01 V3.2` → 第0.5层体验方法论 `B01` → 第1层对外协议 `04/05/06` → 第1.5层体验规格 `B02` → 第2层产品引擎 `02/03` → 第3层实施交付 `B03/B04/07v2 + 07/08/09/10/17`（**算力与设备门槛以 `17` 为准**）

- **唯一任务口径**：`10.开发路线与周期任务总表 V3.0.md`（路线+周期+任务+Gate+RACI；**周期基线 = 5 周**）。V2.0 已就地升级为 V3.0（同名重命名，**无并行副本**）。`09.开发任务总表 V1.0` 为 I 层工作包索引（169 条 G-A~G-O），10 为 T 层执行单元（WP01–12 + 120 AI Coding Task），两者映射见 10§5.1
- **最新研发路线 = 双主线并行**：Track A AI Intelligence（说得对：Context/Knowledge/Evidence/Agent/Skills/Tools）+ Track B AI Experience（交流自然：Turn-taking/Latency/Explanation/Relevance/Voice/Gesture/Gaze/Interaction Director），在 **Response Orchestrator** 汇合。**产品最小单位 = Conversation Turn**
- **最新周期 = 5 周研发至 RC1（唯一基线，rev.3 · 2026-10-14 用户决策「整个开发计划 5 周内完成」）+ 真实展厅 Pilot 2 周另计**。原 12 周（B03/07v2）**降为延期预案**（触发条件见 10§4.5 的 T1–T4）。里程碑 M0(W1)…M4(W5 RC1)；**B04 的 5 周周次即排期依据，120 Task 无需重排**
- **执行主体（rev.3）= AI Coding 代理为主力**（人类 1–3 人，只做架构/契约/验收/Gate 判定）；门槛为「**AI Coding 并行轨道 ≥4**」，**不再要求 10–12 人核心团队**
- **七 Gate**：G1 形象与口型｜G2 实时语音｜G3 知识可信｜G4 Context｜G5 技能联动｜G6 稳定性｜**G7 自然交互（上线硬门槛）**
- **新增 P0 模块**：Turn-taking Engine、Explanation Compiler、Relevance Gate（双 Gate）、Interaction Director（六 Director）、Answer Planner、Golden Conversation Set、**Interaction Experience Lead** 角色
- **核心 KPI**：TTFMA P50≤1.2s/P95≤2.0s；Barge-in ≤300ms；Relevance ≥4.3；Natural Speech ≥4.2；Avatar Naturalness ≥4.0；三产品北极星 Second-turn Rate / Conversation Depth ≥2.5 轮 / Meaningful Help Rate ≥80%
- **文档口径状态（rev.2）**：`02/03/04/06/07/08` 已按 09§2 的 16 条裁决回写；`B02/B03/B04/07v2` 已按 **10§2 裁决 17** 就地改写为 2D+AIGC 口径（B02 为 2026-10-14 补做）。残留 `UE5/MetaHuman/A2F` 字样仅存在于各文档头部「修订说明」映射表与 07v2 §一历史对照，属**有意保留**。`RAGFlow` 已在 B03/B04 一并更正为「自研 Knowledge Gateway」
- **周期口径已统一（rev.3，角色反转）**：**5 周为唯一生效基线**；`B04 5 周周计划`**升为基线**，`B03 12 周 WBS` 与 `07v2`**降为延期预案**（头部均加 rev.3 块 + 12→5 折叠映射：W3←W3+W4；W4←W5+W6+W7；W5←W8~W12）。B04 §四·补 的 12 周映射（W1 001–010 / W2 011–024 / … / W12 113–120）**降为延期预案**，仅在触发 T1–T4 时启用。「抢周期预案」概念已作废。**G7 不降级**（裁决 32）
- **5 周新增裁决 29–33**：29 周期（5 周唯一基线）｜30 执行主体（AI Coding 代理）｜31 **硬前提：D0 + 商用 AIGC API 账号须 W1 内完成**，否则立即回退 12 周（T1）｜32 G7 不降级，压缩只作用于过程门节奏｜33 **范围回退顺序**（NIS→Proactive Welcome→CMS 高级审批→Analytics 高级看板→多语言→展厅多设备联动；红线：Turn-taking/Relevance Gate/Grounded/口型同步/G7）。另新增路线裁决 **R7**
- **5 周下被明示压缩的内容**（10§4.7）：Experience Hardening 并入 W5、CMS 降最小可用、UX Prototype 合并进 W1、Code Freeze 无缓冲、首轮用户测试降为 8–12 人走查（正式测试移入 Pilot）
- **W1 骨架已落地（rev.2）**：`museum-realtime/`（零依赖 Node 项目）= Conversation Skeleton + Turn-taking 契约先行。7 份 JSON Schema 在 `contracts/`（W1 冻结）；`src/adapters/` 是换真实引擎的**唯一**改动点；`npm test` → 26/26 PASS；`npm run demo` → TTFMA P50 144ms / Barge-in 26ms，W1 Gate 双 PASS。**注意**：node `--test` 必须传 glob（`test/*.test.js`），传目录会 MODULE_NOT_FOUND；macOS 的 grep 对含空格中文长文件名会静默失败，改用 Grep 工具
- **三层契约设计裁决（防路线回退）**：① 状态机跑 12 态、Avatar/UI 只读 5 态粗投影（W8 扩态不改状态机）② 所有 Schema `additionalProperties:false`，3D 遗留字段（gesture/emotion/gaze_target）被契约测试直接拦下 ③ `seq` 为 per-turn 而非全局自增
- **W1 派发包已落地（rev.4）**：`11.W1 周执行计划（日 × 轨道 · 可派发清单）V1.0.md` —— W1 的 Task 001–024 拆成 **24 个可直接派发 AI Coding 的派发包**（§0 Prompt 骨架 + §3 日×轨道排布 + §4 逐条包 + §5 已完成项复核 + §7 周五四关卡 + §8 D0 验证）。五轨道 = A 契约基建(001–006)/B 实时语音(007–015)/C 运行时编排(016–018,024)/D 形象素材(019–023)/E D0 验证(并行)。日分配 D1=6/D2=7/D3=6/D4=5。**11 条已被 rev.2 骨架覆盖**（只是复核+冻结），真正从零做的仅 12 条
- **W2 派发包已落地（rev.7）**：`13.W2 周执行计划（日 × 轨道 · 可派发清单）V1.0.md` —— B04 Task 025–048（**Truth + Context**）拆成 24 个派发包。六轨 = A 知识建模(025–029 Source/Entity/Exhibit/Term/Alias) / B 知识摄取(030–033 Hotword/PDF/DOCX/XLSX) / C 检索与网关(034–038 Gateway/EntityScoped/Keyword/Vector/Merger) / D 证据层(039–042 Object/Authority/EvidenceGate/UNKNOWN) / E 上下文与内容(043–048 四类Context/Snapshot/KnowledgePack) / **F Realtime 深化（编号外，认领 UX-G1）**。日分配 D1–D4 各 6 条。技术依据 `05`（知识/检索/证据）+ `04`（四类 Context）。**Prompt 骨架新增知识层硬约束**（断言须可回溯 source_id+authority_level；UNKNOWN→REFUSE_FACTUAL 禁补全；术语同义由馆方裁定）。**知识层不依赖 4090**，T1 触发也全部有效
- **⚠️ 10 总表 §4.3 Track A 列已校正（rev.7，重要口径）**：原 Track A 与 B04 §四 的 Task 编号块**错位一周**（W2 曾写「Intent Skeleton/Context 基础」）。**裁决 = 以 B04 §四 的 Task 编号块为准**（编号=执行 ID；「24 Task/周 × 5 周」规则）。校正后：**W2=Knowledge/Retrieval/Evidence/Context｜W3=Supervisor/SkillRegistry/6 P0 Skill/Tool/Explanation/Relevance｜W4=Interaction Director 全量/素材片段库/Media·Facility·Route/Compare·Recommend｜W5=CMS/Analytics/评测回归/Infra**。**仅 Track A 改动**；Track B / Gate 列 / §4.4–§4.7 未动（Track B 是体验线，多为编号外工作）。校正后 **Task 编号块 ↔ 周次 ↔ 派发包三者一一对应**
- **契约单一真相源（rev.5）**：机器层 = `museum-realtime/contracts/*.schema.json`（唯一真相）；文档层 = **`04` 附录 A**（event-envelope/turn-state/speech-segment）+ **`06` 附录 A**（agent-request/agent-response/avatar-command/interaction-plan），逐字段对齐；一致性由 `museum-realtime/test/contract.test.js` 自动保证。改契约须同时改 Schema + 两处附录 + 测试（仅 PA 可批）。骨架在用 type：`turn.state_changed` / `asr.partial` / `asr.final` / `agent.request` / `agent.response` / `agent.unknown` / `tts.segment` / `avatar.event`（**严格两段式**）
- **Golden Conversation Set 首版已落地（rev.6，`gc-v1.0`）**：`12.Golden Conversation Set 首版 V1.0.md` + `museum-realtime/golden/`（`gc-v1.0.jsonl` **122 组 × 420 轮** / `anchors.json` 12 锚点 / `avatar-samples.json` 6 段形象样本）+ `src/golden/golden-set.js` 校验器 + `test/golden-set.test.js` 14 项守护（`npm run golden`）。16 类场景 / 4 种行为模式（respond·clarify·proactive_welcome·recover）/ 六维 / 15 条 rubric 全覆盖；G6 显式归 Soak Test。**判定全在行为层、不含史实断言 → 馆方资料交割后只替换锚点 `facts`，剧本不改**。**注意：`gc-v1.0.jsonl` 是受控资产，不得进入知识库/prompt/训练数据**
- **反路线回退双防线**：契约层 `additionalProperties:false` 拦运行时 3D 遗留字段 + Golden Set 测试拦评测资产字段（禁 gesture/emotion/gaze_target/bone/skeleton/blueprint）
- **⚠️ 下一步待办**（10§9）：**D0 三档并行执行**（**任一档即可** —— 4070 8G / Apple Silicon Mac / 普通 PAD，**不要求 4090**）；用骨架回放剧本采集时延（需 ASR/TTS 账号）；Golden Question Set 首版（L1 层 300–500 题）与锚点 `facts` 替换（需馆方资料交割）；甲方 7 项决策 + 媒体授权可展清单 + 空间/POI 数据；RC1 判定与 Pilot 准备；**对外交付前必须闭环** SoulX 商用确认邮件 + Wan2.1/LTX-Video 许可
- **★ 本机可做项**：十项已完成（`11.`–`16.` 五份派发包覆盖 B04 全部 120 个 Task 001–120 无遗漏）；**但 2026-10-15 算力架构变更（rev.12）重新打开了三项**：① **`deployment-profile` 契约**（`17` §8.3 —— `museum-realtime/contracts/` + `src/runtime/` 档位解析 + 测试扩展）；② **多提供商大模型接入设计**（DeepSeek / 千问 / 豆包，声明式 provider + 横向评测；**开发测试期免许可顾虑**，见裁决 35）；③ **`B02` 时延预算补「网络跳」一节**。其余推进仍需外部资源。
- **W1–W5 派发包的格式契约（已定型五份，如需新增周次沿用）**：① 头部表（版本/上位依据/任务来源/技术依据/周期/执行主体）；② §0 每日节奏 + **Prompt 骨架**（W1 七条为基底，每周**只增不改**：W3 +8–12，W4 +13–17，W5 +18–22）+ 状态图例；③ §1 目标与出口（含"硬前提"）；④ §2 轨道表 + §3 日 × 轨道矩阵（**每日 6 条 × 4 天 = 24**）；⑤ §4 派发包（每包：主责/依赖/状态 + 任务说明 + 交付物 + 验收 4–5 条）；⑥ §5 可复用资产；⑦ §6 每日集成与自检；⑧ §7 周五四类人工关卡；⑨ 编号外 F 轨（认领当周的门）；⑩ 风险与触发；⑪ **口径说明**（B04 Gate ↔ 10 总表门的映射）；⑫ 与其他文档的关系
- **口径澄清的统一规则（rev.8/9/10 三次实践得出）**：① 当 B04 某周 Gate 与 `10 总表 §6.2` **时点不一致**时 → **一律「B04 Gate 降为预判 + §6.2 时点不变」**（W3 早于门、W4 晚于门，规则同一条）；② 当 B04 某周给出的是**出口 Gate**（W5 → B04 §五 RC1 七大 Gate）时 → **无时点问题，只需编号映射**，并处理两处不对应（B04 Gate 2 Turn-taking **并入 G2**；本表 **G1 形象与口型** 保留为法定 Gate，由 F-5 按 RC1 标准收紧 T4 ≤300ms）
- **10 总表 §4.7 的三处压缩口径（W5 必须遵守）**：① CMS 只做**最小可用**（能导入/能审/能发布）；② 真实用户测试**30–50 人 → 8–12 人走查**；③ 原 W10 Experience Hardening **整周并入 W5**（风险最高项）
- **W3 派发包（`14.W3 周执行计划…V1.0.md`，838 行）**：Task 049–072 六轨（A Agent 内核 / B 首批 6 Skill / C Tool 层 / D Explanation / E Relevance 与纠错 / **F AIGC 形象包 v1**认领 **AV-G1**）；日排布 6/6/6/6=24；三道门 **DATA-G1(中)+INT-G1(末)+AV-G1(末)**。**Prompt 骨架新增第 8–12 条**：Skill 不直连外部（走 Tool+授权）/ 路由不猜 / **Answer First（结构保证）** / **Relevance Gate 三态（OFF 不得作答、禁旁路）** / **反附和（=G7 硬失败）**。**两处口径**：① B04 Week3 Gate ↔ 10§6.2 `AGENT-G1`/`UX-G2` 改为**双时点判定**（W3 末预判 + W4 正式判）；② 10§5.3「落 Track B」= **验收归属**（WP07/G-H）**非「编号外」**，编号以 B04 的 063–072 为准
- **硬阻塞**：RTX 4090 工作站（G-A-01 口型实测）、商用 AIGC API（Qwen Image + 即梦）、甲方 7 项决策、馆方资料交割

---

## MuseumGuideUE（UE 数字人工程，RT-3D-DigitialHuman 下）
- **引擎：UE 5.8 实际装在 `/Users/zeemenzhou/UnrealEngine/UE_5.8`**（不是 /Users/Shared/Epic Games）。权威确认方式：`~/Library/Application Support/Epic/UnrealEngine/Install.ini` 的 `[Installations]`。Changelist 58210709，约 43GB，是**已编译的 Installed Build**（`Engine/Build/InstalledBuild.txt` 存在 → UBT 只编工程侧模块）
- Epic 账号登录过的 MachineId/AccountId 在 `~/Library/Application Support/Epic/Epic Games/KeyValueStore.ini`
- 已转为 **C++ 工程**（新增 `Source/`：Target.cs ×2、MuseumGuideUE.Build.cs、GuideSelfTestCommandlet）。`.uproject` 必须有 `Modules` 段，否则模块编译成功但引擎不加载
- 工程结构坑（改结构时别回退）：① `.uproject` 缺 Modules → commandlet "could not find the class"；② 跨模块符号要标 `GUIDECORE_API`（UBT 生成的 `Definitions.<Module>.h` 里定义的 DLLEXPORT），否则 dylib 不导出 `guide::` 符号；③ 有 Public/+Private/ 时必须 `PublicIncludePaths.Add(ModuleDirectory)`；④ 成员名与类型同名会隐藏类名，要写 `guide::SeqGate Gate;`
- 验证命令（都已实跑通过）：单测 `cd Plugins/GuideDriver/Source/GuideCore && sh build_tests.sh && ./guide_core_tests`（88/88）；编译 `"$UE/Engine/Build/BatchFiles/Mac/Build.sh" MuseumGuideUEEditor Mac Development -project=... -waitmutex`；引擎内自检 `UnrealEditor-Cmd <uproject> -run=GuideSelfTest -unattended -nullrhi -nosplash -nopause -stdout`（约 25s，**必须放开沙箱**，否则卡在 DDC/ZenServer 且 ps 被禁）
- 自研插件 Plugins/GuideDriver：GuideCore 纯 C++17（零 UE 依赖，可独立 clang++ 单测）+ GuideDriver UE 适配层；协议=guide-agent/ue/驱动协议-v1.md
- **seq 语义（网关/UE/文档三方对齐）**：seq<=0 恒执行且**不推进水位线**；正数严格递增；非 control 指令按 id 幂等去重
- ⚠️ **人物写实度根因已定位并解决一半**：引擎 29 个 Preset（`/MetaHumanCharacter/Optional/Presets/`，29 个，类=MetaHumanCharacter）是真人参数化脸（1394/1397 维非零系数），原资产只有 133 维。已复制 `Aera`（韩系女）→ `MH_MuseumGuide`，身高 168 已激活、发型 `WI_Hair_M_BobStraight` 已选、assemble+保存；旧资产备份 `MH_MuseumGuide_Old`。**Core Data 已装**（Optional 齐了，警告消失）
- **MetaHuman 脚本化（ue/scripts/）**：`mh_build_candidates.py` 生成角色（可换基底预设）、`mh_render_one.py` 出预览图（环境变量 MH_PREFIX/MH_CHAR_PATH 传参，输出 `ue/previews/`）、`mh_rig_and_build.py`（Cmd：云绑定+纹理源）、`mh_build_in_editor.py`（编辑器：最终构建）。真实槽位名：Hair/Eyebrows/Beard/Mustache/Eyelashes/Peachfuzz/Outfits/Top Garment/Bottom Garment/SkeletalMesh/Character。面部=`get/set_face_model_coefficients`（1397 维）；身体约束 30 项（Masculine/Feminine 正值=女）。Optional 后装要 `scan_paths_synchronous(force_rescan=True)` 否则注册表过期。**预设年龄差很大：Sook-ja 是老年女，Aera 才是年轻东亚女**
- **自动化出图 5 坑**：① UnrealEditor-Cmd 在 Mac 永远 NullRHI → 必须完整 UnrealEditor + `-ExecutePythonScript`；② `capture_every_frame=False`+手动 capture → 全黑，保持 True；③ 位段属性名不带 b_ 前缀；④ 多捕获共用 RT 会互相覆盖，每机位独立 RT；⑤ 编辑器在脚本结束后只多活 2~3 tick，导出要放 slate post-tick 跨帧做
- **最终构建管线（已全部跑通，2026-10-07）**：try_add_object_to_edit → request_auto_rigging(JointsAndBlendShapes, blocking=True，云服务，Epic 登录态在 Cmd 会话也有效) → request_texture_sources(blocking) → build_meta_human（Cinematic，**必须完整编辑器**，TextureGraph 在 NullRHI 下不能烘焙）→ 产物 93 资产/392MB 在 `/Game/Characters/MetaHumans/MH_MuseumGuide_Built/MH_MuseumGuide/`（BP_MH_MuseumGuide + Face/Body SKM + 烘焙纹理 + Grooms + Clothing）。CanBuild 必须在编辑态内查，顺序：数据加载→绑定→纹理→构建
- **当前状态**：MH_MuseumGuide=Aera 基底+168cm+黑bob，已绑定+构建成品。遗留：①服装=默认内衣（白衬衫+蓝马甲需 Fab/交互式 Creator 下载）②脸型与参考照片非逐像素一致（需 Creator 照片流程，Epic 登录交互式）③定稿后 MH_MuseumGuide_Old 已过时可清理
- 人物精修必须在**交互式**编辑器会话登录 Epic 账号（无人值守报 EOS_InvalidAuth）
- guide-agent 联调基线：`node tools/test-protocol-conformance.js`（18 项）；指令通道 ws://host:PORT/
- 用户已判定 Blender 版数字人（museum_host_realistic.glb）不达标，勿再投入 Blender 打磨
- 文档：`MuseumGuideUE/ue/UE工程编译与联调指南.md`（已同步真实引擎路径与全部验证命令）
