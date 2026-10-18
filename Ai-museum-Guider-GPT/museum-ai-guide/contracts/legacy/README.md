# 内部 legacy 双轨与消费者清单

2026-10-15：对外同名定义已替换为 A 区原文；这三份旧定义仅供现有 B 区内部链路过渡。
不得将 legacy 输出直接发送给 A 区播放器，也不得把 gesture 自动映射为未经审核的视频 clip。

| 隔离定义 | 当前消费者 | 退出条件 | 状态 |
|---|---|---|---|
| agent-request-snapshot | museum_agent.runtime.Supervisor.run；现有 `/v1/respond` 与技能回归 | 新入口完成 A 请求到可信 Context Resolver 的适配及权限、重放测试 | ⏳ 未迁 |
| interaction-plan-3d | InteractionDirector、InteractionPlayback；内部 response-envelope；interaction fixtures；历史 UE5 参考消费者 | 2D Director、素材白名单与实际播放器替换全部消费者 | ⏳ 未迁 |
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
