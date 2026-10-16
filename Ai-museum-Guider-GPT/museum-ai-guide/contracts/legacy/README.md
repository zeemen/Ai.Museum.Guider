# 内部 legacy 双轨与消费者清单

2026-10-15：对外同名定义已替换为 A 区原文；这三份旧定义仅供现有 B 区内部链路过渡。
不得将 legacy 输出直接发送给 A 区播放器，也不得把 gesture 自动映射为未经审核的视频 clip。

| 隔离定义 | 当前消费者 | 退出条件 |
|---|---|---|
| agent-request-snapshot | museum_agent.runtime.Supervisor.run；现有 `/v1/respond` 与技能回归 | 新入口完成 A 请求到可信 Context Resolver 的适配及权限、重放测试 |
| interaction-plan-3d | InteractionDirector、InteractionPlayback；内部 response-envelope；interaction fixtures；历史 UE5 参考消费者 | 2D Director、素材白名单与实际播放器替换全部消费者 |
| realtime-event-envelope | B museum_realtime.protocol 及其 websocket 服务、测试和历史 UE5 参考客户端 | 迁移至 A 会话/轮次序号分配器并完成打断、乱序与回放验收 |

保留至少一个迭代。删除前须逐项确认消费者迁移；本批未删除消费者、未宣称现有 HTTP/WebSocket 已输出 A 协议。
`interaction/response-envelope` 仍为内部 legacy 包装，显式引用隔离定义。

第二批进展：只读 A 请求已可通过 CanonicalAgentBridge 获取可信快照并投影 2D 回复，
新入口须显式启用。旧消费者尚未迁完，以上退出条件与双轨保留期继续有效。
