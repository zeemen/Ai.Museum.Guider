# A → B Agent HTTP 接入（第三批）

2026-10-15：A ConversationSkeleton 现在可显式注入 HttpAgentAdapter，接入 B 区默认关闭的 `/v2/agent-events`。
保留原 Mock Agent 默认行为；ASR、TTS 和 Avatar 仍为 Mock，未构成真实终端验收。
七份冻结 schema 均未改动。

## 服务组装

B 服务须显式使用 `create_app(terminals, enable_canonical=True)`。
A 组装时提供已通过 Context Resolver 打开的 sessionId、固定服务 origin 和终端凭据：

```js
import { ConversationSkeleton } from '../src/runtime/skeleton.js';
import { HttpAgentAdapter } from '../src/adapters/http-agent.js';

const sk = new ConversationSkeleton({
  sessionId: resolverOpenedSessionId,
  agentAdapter: new HttpAgentAdapter({
    baseUrl: process.env.MUSEUM_AGENT_ORIGIN,
    apiKey: process.env.MUSEUM_AGENT_API_KEY,
  }),
});
```

外部 Agent 默认 context 为 `{}`，由 B 使用已认证 Gateway 获取可信快照。
可注入 `contextProvider({sessionId, turnId, token})` 返回可信来源的内联 context 断言；
断言仍由 B 对照 Resolver 快照核验，不提供客户端改写 canonical context 的入口。
原 Demo 的展厅、展品、visitor_type、history_turns 仅保留在默认 Mock 路径，不进入 HTTP 默认请求。

固定 origin 只允许 HTTPS 或本机 loopback HTTP；拒绝 URL 凭据、query、hash 和自定义路径。
凭据为私有字段，仅发送到固定 `/v2/agent-events`；禁止跟随重定向，不自动重试。
默认超时 10 秒（可配置 1–30000ms），响应体默认上限 256KiB（最大可配置 1MiB）。
body 流读取也受同一截止时间与累计字节上限控制；错误消息不包含凭据、响应正文或访客文本。

## 协调器与序号

- 使用 TurnStateMachine 现有唯一 SeqAllocator。
- 在发布 agent.request **之前**连续分配 request 与 response 两个槽位。
- agent.request 的 payload 为完整 A agent-request；通过 adapter 第三个参数传递 envelope / responseSeq。
- adapter 将预留 responseSeq 写入 `X-Response-Seq`，不另建分配器。
- 校验返回信封的 type、source、session_id、trace_id、turn_id、seq，以及回复的 request_id / trace_id / turn_id。
- 只有当前、未取消的同一个 token 和 AI_THINKING 状态允许发布 agent.response。
- 协调器以预留 seq 在本地重新封装响应；远端 event_id / ts 用于传输校验，不直接作为本地事件发布。
  本地消费者按本地事件身份及 `(session_id, turn_id, seq)` 处理消息。
- 取消、失败时预留槽位留空，不能重用或回退。状态变化与 Agent 事件现共用同一 trace。

每个 speech-segment 都单独校验冻结契约、所属轮次与 ID 唯一性；递归拦截旧 3D 和危险对象字段，
拒绝非有限/不安全数值、过深对象和过大语音输出。
HTTP 默认拒绝所有非空 clip_id 与媒体 ID；经审核素材可通过服务器组装的 allowedClipIds 显式开放。
目前 B 桥接器仍仅输出 null clip，未接入实际素材目录。

## 取消与失败

barge-in 取消统一 token 并触发 AbortController；调用者不必等远端返回即可收口。
即使测试传输忽略 AbortSignal，调用也会因取消/超时结束，迟到结果不能进入新轮次。
取消回调、定时器和 body 流会清理；断开 HTTP 不保证 B 的只读后台计算已终止。
B 的动作技能仍被桥接层拒绝，因此本批不通过取消请求执行设备动作。

每次异步 Context、Agent、Avatar 等待后均再次检查轮次与 token。
修复 Mock TTS 在首音等待结束后先触发 T5、再检查取消的竞态；取消后不会再记首音或播报。
未关闭的轮次拒绝并发 handleUtterance；打断后按原接口 interrupt → resumeListening → 下一轮。
Agent 网络/契约失败不播报，发布不含原始错误信息的 agent.error 并进入 ERROR；
由现有状态机 recover/reset 继续恢复，不将非法回复转成可播放内容。

## 回归

```sh
npm test
npm run test:agent-integration
```

普通 Node 测试仍零外部依赖、无需 Python；当前 68 项全部通过。
显式联调需同一 monorepo 的 B `.venv`，或用 `MUSEUM_TEST_PYTHON` 指向已安装 B 依赖的 Python。
联调脚本仅启动可销毁的 loopback fixture：真实 FastAPI/Supervisor/Context Resolver，
MemoryContextStore 和明确的合成知识夹具。临时凭据随机生成，不写报告；服务在结束时关闭。
覆盖 CONFIRMED / UNKNOWN、认证、伪造 context、逐轮序号与 trace 一致性。
结构化报告：`evaluation/agent-bridge-http.json`。

Node 用例另覆盖网络取消、超时、卡住的 body、超大正文、非法 JSON、错误信封关联、
旧 3D 字段、未经审核 clip、重复语音片段，以及旧回复迟到到下一轮完成后的情况。
该验证不能替代真实 ASR/TTS、2D 素材播放器、AEC/VAD 或现场五维自然度验收。
