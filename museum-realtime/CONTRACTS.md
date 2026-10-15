# Museum AI Guide · 契约先行总览（W1）

> 本目录是 **契约冻结区**。所有服务（Realtime / Agent / Knowledge / Avatar / CMS）之间的交互，
> 必须先在此定义 Schema，再由 AI Coding 按 Schema 实现；**禁止先写实现再倒推契约**。

- 版本：**v0.1（W1 冻结）**
- 上位依据：`01.展馆AI导览员_产品与技术方案_V3.2.md`、`04.Museum Context Protocol V1.0`、`06.Museum Agent Skills & Tool API Spec V1.0`、`B02 自然交互体验系统 UX 技术规范`、`B03 WBS V2.0`、**`10.开发路线与周期任务总表 V3.0`（周期基线：5 周）**
- 覆盖任务：B04 **Task 002 / 003 / 004 / 013 / 019 / 020 / 074**（**5 周基线**：前六项在 **Week 1**，Task 074 在 **Week 4**；12 周延期预案下对应 W1–W2、W8）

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
npm test          # 40 项：Schema 正/反例 + 状态机 + R0 端到端 + Golden Set 14 项
npm run demo      # 打印 R0 全链路事件轨迹与时延报告
npm run golden    # Golden Conversation Set 覆盖报告（122 组 × 420 轮）
```

`test/contract.test.js` 会把 **Conversation Skeleton 跑出的每一条 Envelope** 逐一送去校验，
等于给整条链路加了一道"协议防火墙"。

`test/golden-set.test.js` 对评测资产做同样的三件事：结构校验、覆盖度校验、**反路线回退校验**
（`avatar` 动作必须属本节 §2 的九档 action 封闭集；禁止 `gesture` / `emotion` / `gaze_target` 等 3D 遗留字段）。
——契约层拦运行时字段，Golden Set 层拦评测资产字段，两道防线互补。
