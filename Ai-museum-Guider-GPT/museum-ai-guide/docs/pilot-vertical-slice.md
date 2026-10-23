# 单点位产品纵向验证：真实服务启动与会话装配

2026-10-21。本批解决“测试夹具能启动，常规入口却无法供浏览器使用”的接入缺口。
产品纵切范围仍为：一个形象、一个点位、少量经审核展品，真实腾讯云 ASR/TTS、真实 Agent/Resolver 和媒体播放；不以固定 Mock 回答代替真实知识链路。

## 当前缺少的外部条件

本机本次只检查了语音配置的脱敏状态：ASR/TTS 均为腾讯云且尚未配置完整凭据；A区正式素材目录仍为空。没有调用腾讯云或创建生产会话，没有假定真实展品已经审核。
因此本批可以验证启动装配和可信会话操作，**不能宣布真实纵切、口型或 RC1 已完成**。请在本地语音设置页填写自己的 SecretId/SecretKey，不要提交源码或发到聊天。正式形象和展品须经既有审核链提供；不会自动把测试夹具批准为真实资产。

## 1. 准备真实服务环境

从 B 区 `museum-ai-guide` 根目录运行。已有 `.venv` 和依赖可复用。各终端须安全注入环境变量；模块不会自动加载 `.env`。不要把凭据放入命令参数。

需要：

- 已迁移且有审核资料的 Knowledge 数据库；独立 `KNOWLEDGE_READ_API_KEY` 与 `KNOWLEDGE_WRITE_API_KEY`，及 `KNOWLEDGE_DATABASE_URL`。
- 已配置的 Redis、`REDIS_URL`、可信 `CONTEXT_TERMINAL_REGISTRY`、`CONTEXT_TERMINAL_KEYS`。
- `AGENT_TERMINAL_KEYS` 为相同终端ID配置独立 Agent 凭据。Agent 用对应的 Context key访问 Context Gateway；两个服务凭据不混用。
- `KNOWLEDGE_BASE_URL`（通常本机8103）和 `CONTEXT_BASE_URL`（通常本机8102）。终端绑定的馆/厅/空间及所选展品应一致，由 Resolver 检查。

设置模块路径：

```sh
export PYTHONPATH=services/museum-agent:services/museum-context:services/museum-tool-gateway:services/museum-knowledge
```

分别在有相同私密环境配置的终端启动：

```sh
.venv/bin/python -m museum_knowledge.api
```

```sh
.venv/bin/python -m museum_context.api
```

```sh
AGENT_ENABLE_CANONICAL=1 .venv/bin/python -m museum_agent
```

Agent仍仅监听127.0.0.1，默认8101。新开关只接受`0`/`1`；未设置或`0`保留原行为，`/v2/agent-events`不存在。`1`才注册A区正式契约路由，并为终端Principal加入该桥接要求的`context.read`。`/v1/respond`保留现有语义。

该开关**不会**创建会话、赋予`context.write`或自动授权设备。canonical桥接仍只放行final/respond，只读投影继续拒绝未知模式、伪造上下文、媒体动作和设备操作；这不是解决G5联动的绕行开关。`/health`仍只说明进程存活。

## 2. 由 Resolver 建立/选择会话

在同一私密配置环境运行，替换为真实、已登记ID：

```sh
.venv/bin/python -m museum_agent.session --terminal-id YOUR_TERMINAL_ID --exhibit-id YOUR_EXHIBIT_ID
```

命令通过`CONTEXT_BASE_URL`和该终端在`CONTEXT_TERMINAL_KEYS`中的key，依次调用受权限和schema约束的`session.open`、`exhibit.select`。选择时使用Resolver刚返回的revision进行CAS，绝不直接写数据库或组装canonical快照。未知展品、馆厅不匹配、过期/无权会话、revision冲突都应失败，不自动重试或回退。

输出只含`session_id`、终端/空间ID、当前展品及revision，不输出密钥、历史对话或完整快照。`scope=resolver_session_only`、`product_gate_eligible=false`；`ready=true`只表示Resolver会话已有当前展品，不代表Agent/语音/数字人可用。未选展品时`ready=false`并退出1，保留Resolver创建的会话供后续选择，不伪造默认展品。

复用会话/切换展品：

```sh
.venv/bin/python -m museum_agent.session --terminal-id YOUR_TERMINAL_ID --session-id RESOLVER_SESSION_ID --exhibit-id NEXT_EXHIBIT_ID
```

仅检查已有会话：

```sh
.venv/bin/python -m museum_agent.session --terminal-id YOUR_TERMINAL_ID --session-id RESOLVER_SESSION_ID
```

终端/会话/展品ID仅允许1–128位字母数字、下划线或连字符。Context地址须为HTTPS或本机HTTP origin，不允许URL内凭据、查询或片段；无任意HTTP工具出口。错误采用固定脱敏提示。会话仍受Resolver TTL约束，过期后由操作者显式重建。

## 3. 连接浏览器协调器

在 A 区 `museum-realtime` 目录安全设置`MUSEUM_AGENT_API_KEY`，其值必须与该终端的Agent凭据相符。使用上一步返回的会话ID和真实已审核素材路径：

```sh
npm run local -- --manifest /absolute/path/approved-catalogue.json --media-root /absolute/path/approved-media \
  --agent-origin http://127.0.0.1:8101 --session-id RESOLVER_SESSION_ID \
  --asr-config "$HOME/.config/museum-guide/asr.json" \
  --tts-config "$HOME/.config/museum-guide/tts.json"
```

不要加`--mock-agent`，不要替换成test/fixtures启动脚本。打开启动地址、启用声音、录音提问，确认答案来自真实知识并带相应证据状态。可先运行`local:check`检查本机配置，但不把它当真实业务验收。

## 4. 第一轮验收样本

记录同一会话的以下过程，保留截图/录像与脱敏指标：

1. 对当前展品提问，核对审核事实、证据状态及正确发音。
2. 对上一回答追问，核对Context历史与指代；不能用固定回答“通过”。
3. 通过上述受控选择切换到第二件展品，再问同类问题，确认没有继续讲旧展品。
4. 取消识别或回答，下一轮重新提问，确认旧结果不再播放。
5. 问无证据的问题，确认没有编造；模拟服务错误后确认恢复，不静默切供应商。

当前口型、免按键VAD/AEC、完整五阶段及实体设备联动仍是独立待办。整场与G1–G7标准继续按产品复核报告执行。

## 本批软件验证边界

新增入口装配测试覆盖默认关闭/显式启用、正确Context权限、401鉴权、上下文伪造拒绝、媒体/未支持模式拒绝、关闭客户端及非法配置。会话命令测试使用真实Resolver的内存测试装配与合成知识，覆盖创建/选择/CAS、所有权、没有默认展品、不重试失败、脱敏输出和服务地址限制。测试不替代Redis/云账号/真实馆藏/实物设备验收。

最终软件验证（2026-10-21）：B区541通过、4外部Redis/PostgreSQL跳过、1既有弃用警告；全仓lint与格式检查通过，Agent18个源文件类型检查通过。A→B Node/Python合成回环集成通过。真实云账号、口型、正式素材和现场设备未验收。
