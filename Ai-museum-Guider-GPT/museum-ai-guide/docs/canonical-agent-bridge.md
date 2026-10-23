# 可信 Context 与 2D Agent 接入（第二批）

2026-10-15。本批新增只读 `CanonicalAgentBridge`、`video_interaction_plan` 及默认关闭的 A 契约 HTTP 入口。
七份 A 区冻结 schema 未修改，旧 `/v1/respond` 继续内部 legacy 双轨。

## 请求与信任边界

桥接器仅接受 A `agent-request`，支持 `mode=respond` 且 `query.is_final=true`。
`proactive_welcome` / `clarify` / `recover` 在对应流程实现前明确拒绝，不能静默当普通回答。
必须具有 `agent.reply`、`context.read` 权限，认证主体须匹配 Resolver 快照的终端。
所有 Context 读取均通过已绑定凭据的 Context Gateway；桥接器不写数据库、不写会话。

客户端 `context` 是可选字段断言：space_id、current_exhibit_id、history_turns 必须与服务端当前快照一致。
history_turns 指当前保留的历史条目数（最多八条），不是 turn_id 减一。
Resolver 尚无已核实 visitor_type，因此只接受省略或 null。
断言不一致返回 409；过期快照也返回 409。空 context 使用服务端快照，绝不把客户端值写成 canonical context。
内部请求固定引用这份服务端 snapshot_id，后续展品切换不能替换该请求的快照。

A 未定义 ASR confidence，本批按已提交的最终文本处理，不捏造识别置信度。
输入须非空且不超过现有字符策略；total_target_ms 接受 1000–30000，约束编排语音长度。
first_audio_target_ms 仍是目标信息，并非已实现的端到端首音或 wall-clock 超时保证。

## 技能与输出

只放行 ExplainExhibit、AnswerKnowledgeQuestion、FacilityQuery、Navigate、CompareExhibits、RecommendNext、Fallback。
ShowMedia、ConversationControl 在调用技能前拒绝，传给 Supervisor 的权限也去除 device.show、conversation.stop、context.write。
返回 actions / context_updates 或未支持技能会拒绝输出。只读事实请求不缓存答案，每次重新经过 Evidence Gate。

状态投影：SUCCESS→ok，PARTIAL_SUCCESS / NEED_CLARIFICATION→partial，NO_EVIDENCE→unknown，
NOT_ALLOWED / UNSUPPORTED→refused，TOOL_FAILED / ERROR→error。
仅 CONFIRMED 的 evidence_ids 进入 evidence_refs；非确认状态仍由原 Evidence Gate 生成安全回退文本。
保留请求 request_id / trace_id / turn_id，语音片段重编为 SEG-01 起的 A 合法 ID，所有片段绑定同一轮次。
旧 avatar 与片段中的动作字段采用白名单投影完全隔离，不把 gesture 名当视频素材 ID。

未接入素材目录时只输出 clip_id=null，2D Interaction Plan 为 clips=[]、media=[]、timing=[]。
不伪造视频、媒体或时间估计；Director 遇到非空 clip_id 明确拒绝，等待审核素材白名单接入。
调用方提供合法 interaction_id；新 Director 不调用旧 3D InteractionDirector.plan。

## HTTP 入口与序号归属

服务组装时显式 `create_app(terminals, enable_canonical=True)` 才注册 `POST /v2/agent-events`，默认 404。
凭据仍为已配置终端的 `Authorization: Bearer <key>`；本批未启用任何生产部署。

请求 body 是完整 A event-envelope，type=agent.request、source=system，payload 为 A agent-request。
外层与 payload 的 trace_id / session_id / turn_id 必须一致。
A 区协调器在发送请求前，须为 agent.response 预留紧邻请求的下一个 seq，
通过 `X-Response-Seq` 传入；该值必须等于请求 seq+1。缺少或错误返回 422，不分配本地序号。

成功 HTTP 200 只返回一个 A event-envelope：type=agent.response、source=agent，payload 为 A agent-response。
响应使用预留 seq 和原 trace/session/turn；event_id 为新生成 ID。2D Interaction Plan 可由响应另行构建，
不在 HTTP 内凭空占用第二个序号。失败使用 HTTP 401/403/409/422 等错误，不伪造成功业务事件。

单一 seq 分配器、当前轮次与取消状态仍由 A 区协调器负责。它必须在收到回复时拒绝已取消/过期轮次，
失败时允许预留序号留下空位；禁止把迟到响应直接插入已结束轮次。
本批未实现 A 区 HTTP adapter、网络取消、播放器或 ASR/TTS 厂商接入，因此此入口保持显式启用。
已有 UX recorder 仍服务于 legacy 入口；不把本批 HTTP 响应时间记为真实首音时延。

## 验证

Agent 用例覆盖真实 Context Resolver 的快照固定、客户端 context 拒绝、终端所有权、权限、预算、部分识别、
非确认事实回退、证据撤销、2D 空素材计划、事件关联与预留序号；另有真实 loopback HTTP 测试，结束时关闭服务。
知识答案由明确的测试夹具提供，不代表真实馆藏验收。
完整质量与原生 PostgreSQL/Redis 隔离恢复报告见 `evaluation/canonical-agent-storage.json`。

本次实测：533 passed、0 skipped，十项完整门禁全部通过；真实 PostgreSQL 恢复到独立新库通过，
Redis 集成通过；临时服务、进程与集群已清理。保留一条既有 Starlette/httpx 弃用警告。

后续进展（第三批）：A 侧 HttpAgentAdapter 与协调器预留序号、取消/迟到消费门禁已实现，
真实 Node→Python loopback 已通过。前述「A 侧 adapter 尚待实现」为第二批时点记录；
当前剩余真实 ASR/TTS、播放器与已审核素材接入。详情见 A 区 `docs/agent-http-adapter.md`。

## 标准进程装配补充（2026-10-21）

`python -m museum_agent`现可通过`AGENT_ENABLE_CANONICAL=1`显式注册正式路由，并为终端Principal加入`context.read`。默认仍关闭，只接受0/1。会话由`python -m museum_agent.session`经可信Context网关建立/选择，不借用测试夹具；完整步骤见[pilot-vertical-slice.md](pilot-vertical-slice.md)。这不开放ShowMedia/Context写入给canonical桥接，也不代表真实语音/口型/现场验收。
