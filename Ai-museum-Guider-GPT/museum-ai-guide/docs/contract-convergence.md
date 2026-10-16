# 跨区契约收敛：第一批

2026-10-15，依据裁决 17/36，A 区七份冻结契约为唯一跨进程权威。

B 区三个原同名路径已逐字对齐 A 区：agent/agent-request、events/event-envelope、interaction/interaction-plan。
其余四份权威副本位于 contracts/canonical。副本保留 A 的 Draft-07 和原始 $id，不增加本区版本字段。
现有三份旧定义位于 contracts/legacy，使用独立 $id，消费者清单见该目录 README。

museum_agent.canonical.validate_canonical 提供显式新边界校验，按 Draft-07 校验冻结原文，
并检查嵌套 speech-segment、轮次一致性、segment_id 唯一性，递归阻止旧动作字段通过开放对象槽位泄漏。
事件信封校验不等于 payload 校验；接入方仍须按事件类型调用对应契约校验。
seq 仍由 A 的轮次协调器分配，本批未增加第二个序号分配器。

测试在同一 monorepo 检出中比较全部七份副本与 A 原文；缺少 A 目录会明确失败，不跳过一致性检查。
现有 API 与 WebSocket 通过显式 legacy 路径维持内部双轨，未转为对外接口。
下一批仍需可信 Context 到 A agent-request 的适配、2D Director、clip 白名单及真实 Agent 接入。
没有视频资产时不得用旧动作名伪造 clip_id。

验证：B 全量质量门禁与 A Node 回归；真实 PostgreSQL/Redis 通过隔离存储运行器另行验证。
本批不包含实际 2D 播放器、ASR/TTS 厂商或现场终端验收。

本次实测结果：B 区 493 passed、0 skipped；lint / format / mypy 及全部十项门禁通过。
A 区 npm test：40 passed。原生 PostgreSQL/Redis 备份恢复到独立新库通过，临时进程与集群已清理。
结构化记录：`evaluation/contract-convergence-storage.json`。现有 Starlette/httpx 弃用警告一条。

后续进展：第二批已完成可信 Context 桥接、2D 计划投影及默认关闭的 A 格式 HTTP 入口，
详见 `canonical-agent-bridge.md`；A 侧 adapter、取消消费与素材白名单仍待接入。
