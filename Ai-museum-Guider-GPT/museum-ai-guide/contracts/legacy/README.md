# 内部 legacy 双轨与消费者清单

2026-10-15：对外同名定义已替换为 A 区原文；这三份旧定义仅供现有 B 区内部链路过渡。
不得将 legacy 输出直接发送给 A 区播放器，也不得把 gesture 自动映射为未经审核的视频 clip。

| 隔离定义 | 当前消费者 | 退出条件 | 状态 |
|---|---|---|---|
| agent-request-snapshot | museum_agent.runtime.Supervisor.run；现有 `/v1/respond` 与技能回归 | 新入口完成 A 请求到可信 Context Resolver 的适配及权限、重放测试 | ✅ **2026-10-19 已迁** |
| interaction-plan-3d | InteractionDirector、InteractionPlayback；内部 response-envelope；interaction fixtures；历史 UE5 参考消费者 | 2D Director、素材白名单与实际播放器替换全部消费者 | 🔒 **守卫已立（2026-10-19）**：出口代码守卫 + schema tripwire，见下 |
| realtime-event-envelope | ~~B museum_realtime.protocol 及其 websocket 服务、测试~~ | 迁移至 A 会话/轮次序号分配器并完成打断、乱序与回放验收 | ✅ **2026-10-19 已迁** |

保留至少一个迭代。删除前须逐项确认消费者迁移。

## realtime-event-envelope 退出验收（2026-10-19）

消费者已全部迁至 `contracts/events/event-envelope.schema.json`（与 A 区逐字一致），
legacy 定义**保留但无消费者**，等一个迭代后删除。

- **序号分配器**：`museum_realtime/sequencing.py` 的 `TurnSequencer`。信封 `turn_id` 为**整数**
  （会话内第几轮，0 = 系统级），payload 内原本同名的内部轮次 id 已改名 **`turn_ref`**——
  整数序号与不透明 id 不再共用一个名字。
- **打断**：`close_turn` 后所有业务事件必须重新 `open_turn`；未关闭就开新轮会抛
  `turn_already_open`（409），不静默接管。
- **乱序**：`observe` 返回 `new / duplicate / out_of_order`，与发送水位完全解耦——
  否则上行控制帧（同为 turn_id=0）会把下行序号顶飞，第二条连接必然判乱序。
- **回放**：`TurnSequencer.order` 按 `(turn_id, seq)` 重排并显式报告 `duplicate` 与 `gap`，
  缺口一律点名，不静默补齐。
- **跨连接**：水位存在 store（默认进程内，可换 Redis），重连后 `turn_id` 与 `seq` 继续递增。

事件名同时收敛到 A 区 `^[a-z_]+\.[a-z_]+$`：`error` → **`system.error`**（旧名不含命名空间，
被冻结信封直接拒绝）。

## 剩余两项的迁移顺序

`interaction-plan-3d` 与 `agent-request-snapshot` 仍未迁，二者都比本批深：
前者要同时改 Director 的编排语义与播放器素材白名单，后者要改 Supervisor 的取数路径
（`context_snapshot_id` 引用 → 内联 context）并补权限与重放测试。
按「先机制、后语义」推进，避免在同一批里同时动契约与业务。

## interaction-plan-3d 出口守卫（2026-10-19 · 第二批）

**红线已从文档变成代码**（`museum_agent/clip_guard.py` + `api.py` 出口接入 + 三层测试）：

1. **出口守卫** `assert_plan_has_no_clips`：`/v1/respond` 在 schema 校验后、返回前递归扫描
   legacy 3D 计划，命中任何 clip 语义键（`clip_id` / `clips` / `video_url` / `gesture_clip`
   等 12 个）→ `interaction_clip_forbidden`（409）。即使未来 schema 放开字段，出口也不放行。
2. **schema tripwire**：测试直接读 `SCHEMAS["legacy/interaction-plan-3d.schema.json"]`，断言
   cue 闭集与顶层属性集不含 clip 语义键、`additionalProperties` 为 false——
   有人改 schema 放开字段时**测试先红**。
3. **canonical 2D 计划正式化**：`CanonicalAgentBridge.respond_with_plan()` 成为服务形态
   （此前 `video_interaction_plan` 仅测试可达），产 A 区 2D interaction-plan，
   `avatar.clips` 恒空；源头注入 `clip_id` → `wire_clip_catalogue_required`。
   供无 A 区编排层的直连终端使用；有编排层时 A 区 `skeleton.js` 直接装配。

架构事实（本批确认）：**A 区 Node 侧的 2D Director 已存在**——`skeleton.js` 消费
agent-response 装配 avatar-command，素材白名单 = `ReviewedClipCatalogue`（人工审核
manifest，`review=approved` 才可授权），播放器 = `reviewed-avatar.js` / html-video。
legacy 3D 的**替换条件**已具备，剩余动作是终端切换到 `/v2` 后停用 `/v1` 的
`interaction` 字段（语义迁移，随终端切换批次执行）。

## agent-request-snapshot 退出验收（2026-10-19 · 第三批）

退出条件「新入口完成 A 请求到可信 Context Resolver 的适配及权限、重放测试」逐项达成：

- **适配** ✅：`CanonicalAgentBridge.respond` 把 A `agent-request`（turn 域、内联 context 断言）
  适配到可信 Context Resolver——快照取数、context 断言逐一核对（`wire_context_mismatch`）、
  终端归属（`context_owner_mismatch`）、快照有效期（`wire_context_expired`）、只读技能白名单。
- **权限** ✅：入口要求 `{agent.reply, context.read}`，下发 Supervisor 的 principal
  剥离 `device.show / conversation.stop / context.write`；任何 actions 响应
  → `wire_response_policy_violation`（canonical 入口纯只读）。
- **重放** ✅（本批补齐 + 修一个真实缺口）：
  - 修 **`runtime.py` 回执缺口**：回执只缓存副作用响应，只读请求同 request_id
    **换内容会被静默重执行**。现以 `fingerprints` 登记所有 request_id 的请求指纹：
    指纹不同 → `request_id_reused`(409)；指纹相同 → 照常（只读按设计重查证据，
    副作用仍由回执短路，4096 容量淘汰最旧指纹——淘汰只弱化检测、绝不重放副作用）。
  - 测试 `test_wire_replay.py`（4 项）：只读重放确定性 + 无副作用（桥接与 `/v2` 端到端）、
    request_id 换内容 409（桥接与 `/v2` 端到端）。
  - 语义保持：`rechecks_evidence_on_repeat`（同指纹重查证据）与
    `stop_receipt_and_idempotency`（副作用回执短路）双双保持通过。

legacy `museum-agent-request/1.0` 定义保留至 `/v1` 下线（它仍是冻结信封 `data` 的
内部入参形态）；`/v2` 全程只消费 A `agent-request`。
