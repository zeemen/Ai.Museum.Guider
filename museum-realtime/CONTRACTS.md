# Museum AI Guide · 契约先行总览（W1）

> 本目录是 **契约冻结区**。所有服务（Realtime / Agent / Knowledge / Avatar / CMS）之间的交互，
> 必须先在此定义 Schema，再由 AI Coding 按 Schema 实现；**禁止先写实现再倒推契约**。

- 版本：**v0.1（W1 冻结）**
- 上位依据：`01.展馆AI导览员_产品与技术方案_V3.2.md`、`04.Museum Context Protocol V1.0`、`06.Museum Agent Skills & Tool API Spec V1.0`、`B02 自然交互体验系统 UX 技术规范`、`B03 WBS V2.0`、**`10.开发路线与周期任务总表 V3.0`（周期基线：5 周）**
- 覆盖任务：B04 **Task 002 / 003 / 004 / 013 / 019 / 020 / 074**（**5 周基线**：前六项在 **Week 1**，Task 074 在 **Week 4**；12 周延期预案下对应 W1–W2、W8）

---

## 0. 双契约体系边界声明（2026-10-15 · 裁决 36）

> 仓库内**同时存在两套** `contracts/`。本节划定边界 —— **这不影响 §1–§4 的任何效力**，本节只解决「谁说什么算数」。

| | **A 区（本目录）** | **B 区** |
|---|---|---|
| 路径 | `museum-realtime/contracts/`（本目录） | `Ai-museum-Guider-GPT/museum-ai-guide/contracts/` |
| 数量 | **8 份**（扁平 `.schema.json`） | **34 份**（10 域 + `canonical/` 7 份本目录副本）+ **3 份** `legacy/` 隔离定义 |
| 定位 | **编排骨架契约** —— 全项目跨进程消息的 **唯一真相源** | 该**并行实现**的服务间契约 —— 域内细节自留，**跨进程口径已对齐本区** |
| 强制力 | 本仓库 `npm test` 125 项 + Golden Set 反路线回退校验 | 该实现自带契约校验 + **2D 边界校验**（拦截嵌套 3D 字段） |
| 边界声明 | `contracts/README.md` | 对侧 `contracts/README.md` |

**三条规则**：

1. **对外一律以 A 区为准。** 协议文档（`04` / `06` 附录 A）、交付验收、报价口径引用的都是本目录的 8 份。
2. **B 区可承载其实现内部的域细节**（知识实体 / CMS 队列 / 运维备份等），这些本就不在 A 区收录范围内 —— 属合理分工，不是分叉。
3. **同名即须收敛 —— 已于 2026-10-15 第一批完成。** 两区原有 3 份同名且**定义不兼容**的契约，现况：

   | Schema | 判定与结果 |
   |---|---|
   | `event-envelope` | **A 区为准**（本区含 `turn_id` + per-turn `seq`）→ B 区**已逐字对齐本区**；旧定义移入其 `legacy/realtime-event-envelope` |
   | `agent-request` | **A 区为准**（本区内联 `context` + `mode` + `budget_ms`）→ B 区**已对齐**；旧定义移入 `legacy/agent-request-snapshot`。B 区 `input.type` 多模态枚举如需保留，须走**反向提案** |
   | `interaction-plan` | **A 区为准，且 B 区已改写** —— 原 B 区仍用 `gesture` / `emotion` / `gaze_target`（**§2 规则二与裁决 17 明令禁止的 3D 遗留字段**），现已替换为本区 **2D 语义**，旧定义移入 `legacy/interaction-plan-3d` |

   **⚠️ 原红级风险（裁决 36-a）已降级为「已处置」**：§4 所述「`additionalProperties: false` 从机制上拦住 3D 遗留字段」这道保障，B 区**已恢复**（同名路径对齐本区 + 新增 2D 边界校验 + 跨区一致性测试）。
   **仍待完成的最后一环**：`legacy/interaction-plan-3d` 的**消费者替换**（终端切换后停用 `/v1` 的 `interaction` 字段）—— 迁移前其输出**不得**发给本区播放器，**不得**把 `gesture` 自动映射为未经审核的 `clip_id`。该红线 **2026-10-19 起由代码强制**（B 区出口守卫 `interaction_clip_forbidden` 409 + schema tripwire）。

   **三份 legacy 消费者迁移进度（2026-10-19，全部达成退出条件）**：`realtime-event-envelope` **已完成**（第一批）——B 区 `museum_realtime.protocol` 已只产出本区 `event-envelope`，序号所有权收敛到 `TurnSequencer`（信封整数 `turn_id` 与内部 `turn_ref` 分开命名），打断/乱序/回放三项验收见其 `contracts/legacy/README.md`。`interaction-plan-3d` **守卫已立**（第二批：出口 clip 红线代码化 + 2D 计划服务形态 `respond_with_plan`；本区 2D Director 三件套 `skeleton.js` + `ReviewedClipCatalogue` + `reviewed-avatar.js` 确认齐备，剩余为终端切换）。`agent-request-snapshot` **已完成**（第三批：新入口适配/权限/重放验收齐备，重放指纹登记修复了"只读 request_id 换内容被静默重执行"的缺口；legacy 定义保留至 `/v1` 下线）。**裁决 36-a 三份 legacy 退出条件全部达成**。

**跨区修改纪律**：任何一方改动与对方同名的契约，**必须先回到本表重新判定**，并在两区 `README.md` 各留一行记录。禁止「只改一边、两边静默分叉」。

> 变更来源：用户 2026-10-15 决策「**两者并存各自标注**」（`10 总表` 裁决 36）。完整清单、收敛记录与遗留待办见两区 `README.md`，以及 B 区 `docs/contract-convergence.md` 与 `contracts/legacy/README.md`。

---

## 1. 契约清单

| # | Schema | 作用 | 对应 Task | 冻结级别 |
|---|---|---|---|---|
| 1 | `event-envelope.schema.json` | **一切消息的外壳**。WS / 内部总线 / 遥测统一信封 | 002 | 🔒 W1 冻结 |
| 2 | `turn-state.schema.json` | Turn-taking 状态模型（12 态 + W1 五态粗投影） | 013 | 🔒 W1 冻结 |
| 3 | `speech-segment.schema.json` | 流式语音片段（口语化 + 动作 + 视线 + 情绪） | 004 | 🔒 W1 冻结 |
| 4 | `agent-request.schema.json` | Realtime → Agent 的请求（含 Context Snapshot 与首响预算） | 003 | 🔒 W1 冻结 |
| 5 | `agent-response.schema.json` | Agent → Realtime 的回复（答案 + 可执行计划） | 003 | 🔒 W1 冻结 |
| 6 | `avatar-command.schema.json` | **Avatar Adapter 唯一指令契约**（2D 语义） | 019 / 020 | 🔒 W1 冻结 |
| 7 | `interaction-plan.schema.json` | Interaction Director 输出（Speech/Avatar/UI/Timing 一致编排） | 074 | ⏳ W8 定稿（W1 先占位） |
| 8 | `deployment-profile.schema.json` | **部署档位声明**（DP-A/B/C/D 四档 + 适配器装配 + 16 轴体验差异 + 许可状态） | — （`10` §9 #24） | 🔒 2026-10-18 落地（`17` §8.3） |

### 1.1 `deployment-profile` 要点（第 8 份）

> 上位依据：`17.算力架构与设备适配方案` §3 四档 / §4.1 引擎映射 / §8.3 契约待办；裁决 **34 / 35 / 36 / 39**。

| 项 | 结论 |
|---|---|
| 落点 | 本目录（A 区）—— 档位决定 Adapter 如何装配，且**对外报价与验收必须能引用对外口径** |
| 配置实例 | `config/deployment-profiles/*.json`（**实例名 ≠ 档位**：`DP-C` 与 `DP-C-cpu` 同属 DP-C 档，引擎不同） |
| 解析器 | `src/runtime/deployment-profile.js`（`listProfiles` / `loadProfile` / `assembleAdapters` / `resolveDeployment`） |
| 三条硬约束 | ① `profile_id` 与 `lip_sync_engine` **封闭枚举**（禁第五档、禁野生引擎）；② `experience_delta` **必填且必须完整覆盖 16 轴**（18 号 V1–V5 + A1–A4、19 号 E1–E7）；③ **非法 / 缺失档位显式抛错，禁止静默回退默认档** |
| 降级纪律 | `expected: degraded` **不是**门槛下调 —— `degraded` 只描述「比基准档差」，18/19 的分数门槛与一票否决项在任何档位都不变（裁决 32/34） |
| 测试 | `test/deployment-profile.test.js` **27 项**（4 档正例 + 13 条反例 + 全档装配 + 反静默回退） |

---

## 2. 三条硬规则

### 规则一：Event Envelope 是唯一外壳
任何跨进程消息都必须是 `event-envelope.schema.json` 的实例。字段语义：

| 字段 | 含义 | 约束 |
|---|---|---|
| `event_id` | 全局唯一事件 ID | `EVT-<8hex>-<4digits>`，**幂等去重键** |
| `trace_id` | 一次 Turn 的追踪 ID | ASR→Agent→TTS→Avatar 全程不变 |
| `session_id` | 终端会话 ID | 与 SpaceContext 的终端绑定 |
| `turn_id` | 会话内第几个 Turn | 从 1 开始；**0 = 系统级事件** |
| `seq` | 同一 turn 内序号 | **每 turn 独立计数**，接收方按 seq 排序去重 |
| `type` | `命名空间.动作` | 如 `turn.state_changed` / `asr.partial` / `avatar.command` |
| `source` | 产生方 | `client`/`asr`/`agent`/`tts`/`avatar`/`knowledge`/`ui`/`system` |
| `payload` | 载荷 | 结构由 `type` 决定 |

> **踩坑提示**：`seq` 是 per-turn 的，不要设计成全局自增——否则回放与并发终端会互相污染。

### 规则二：Avatar 只认 `clip_id`，不认骨骼
`avatar-command.schema.json` / `agent-response.avatar_plan` / `interaction-plan.avatar` 中
**不存在** `gesture` / `emotion` / `gaze_target` 这些 3D 语义字段，取而代之：

| 2D 字段 | 语义 | 枚举 |
|---|---|---|
| `clip_id` | 预录/生成**素材片段 ID** | 素材库登记（`avatar/clips/`） |
| `emotion_tag` | 情绪**底片**标签 | 由素材决定，非实时表情驱动 |
| `gaze_variant` | 视线**素材变体** | `look_left` / `look_center` / `look_right` / `look_visitor` |
| `camera_direction` | 机位/朝向变体 | `front` / `three_quarter_left` / `three_quarter_right` / `side` |

> 这是 **R1 路线裁决**落地的关键抽象：只要 Adapter 之后的实现从 UE5 换成 2D 播放器，
> **协议层零改动**——这也是约 85% 任务体系不被形象路线切换波及的原因。

### 规则三：状态机跑 12 态，消费者只看 5 态
- Turn-taking Engine **永远**运行 12 态终态模型（B02 §17 的 7 态 + AI 侧 5 态）；
- **W1 阶段** Avatar / UI 只消费 **5 态粗投影**：`IDLE / LISTENING / THINKING / SPEAKING / INTERRUPTED`；
- **W8 起**放开消费 12 态细态（分阶段落地，见 10 总表裁决 ⑨③）。

好处：**扩态不需要改状态机**，只是让更多消费者开始读细态。

---

## 3. 变更流程（契约冻结后）

```
提案（谁受影响、为什么不改不行）
  → 影响面评估（列出所有消费者）
  → 修订 Schema（版本号 +0.1 或 +1.0）
  → 更新本文档「契约清单」的冻结级别
  → 通知所有实现方，留 1 个 Sprint 双轨兼容期
  → 双轨期结束删除旧字段
```

- **加字段**：除非 `additionalProperties: false` 明确拒绝，否则需同步放开；
- **改语义**：等同删字段 + 加字段，必须走双轨；
- **删字段**：仅在有消费者清单证明无人读取时允许。

> 当前所有 Schema 都是 `additionalProperties: false`：**加字段会被契约测试直接拦下**——这是刻意的。

---

## 4. 校验方式

```bash
npm test          # 125 项：Schema 正/反例 + 档位契约 27 项 + 状态机 + R0 端到端 + Golden Set 14 项
npm run demo      # 打印 R0 全链路事件轨迹与时延报告
npm run golden    # Golden Conversation Set 覆盖报告（122 组 × 420 轮）
```

`test/contract.test.js` 会把 **Conversation Skeleton 跑出的每一条 Envelope** 逐一送去校验，
等于给整条链路加了一道"协议防火墙"。

`test/golden-set.test.js` 对评测资产做同样的三件事：结构校验、覆盖度校验、**反路线回退校验**
（`avatar` 动作必须属本节 §2 的九档 action 封闭集；禁止 `gesture` / `emotion` / `gaze_target` 等 3D 遗留字段）。
——契约层拦运行时字段，Golden Set 层拦评测资产字段，两道防线互补。
