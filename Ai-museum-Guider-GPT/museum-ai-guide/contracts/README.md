# 契约区边界说明 · B 区（并行实现的服务间契约 · **第一批收敛已完成**）

> ⚠️ **本目录不是全项目契约的唯一真相源。**
> 本目录是 `Ai-museum-Guider-GPT/museum-ai-guide/` 这一套**并行实现**的**服务间内部契约**。
> **对外口径、协议文档与交付验收一律以 A 区为准** —— 见 §2 与对侧 `museum-realtime/contracts/README.md`。

- 归属：`Ai-museum-Guider-GPT/museum-ai-guide/`
- 数量：**34 份** `*.schema.json`（10 个域 + `canonical/` 7 份 A 区副本）+ **3 份** `legacy/` 隔离定义（**合计 37 份 schema**）
- 版本取向：JSON Schema **2020-12**；每份带 `"schema": "<domain>-<name>/<ver>"` 版本常量，`$id` 前缀 `https://museum-ai.local/contracts/`
- 当前状态：**第一批收敛已完成（2026-10-15）** —— 三份同名冲突定义已逐字对齐 A 区，旧定义移入 `legacy/` 双轨。**§1–§3 为迁移前状态，当前实况以 §6 为准**；详见 `../docs/contract-convergence.md`

---

## 1. 契约清单（**迁移前**：30 份 / 10 域 · 现合计 37 份，见 §6）

| 域 | 契约 | 数量 |
|---|---|---|
| `agent/` | `agent-request` · `answer-plan` · `explanation-plan` · `question-focus` · `response-plan` · `skill-result` · `museum-tools-registry` | 7 |
| `knowledge/` | `assertion` · `bundle` · `entity` · `exhibit` · `knowledge-pack` · `ragflow-link` · `source` · `term` | 8 |
| `interaction/` | `interaction-plan` · `policy` · `pronunciation-dictionary` · `response-envelope` | 4 |
| `cms/` | `question` · `release` | 2 |
| `context/` | `snapshot` · `terminal-registry` | 2 |
| `events/` | `event-envelope` · `realtime-payload` | 2 |
| `ops/` | `backup` · `bundle` | 2 |
| `analytics/` | `event` | 1 |
| `exhibition/` | `registry` | 1 |
| `speech/` | `speech-plan` | 1 |
| `tools/` | （空） | 0 |

---

## 2. 边界：A 区 vs B 区

| | **A 区** | **B 区（本目录）** |
|---|---|---|
| 路径 | `museum-realtime/contracts/` | `Ai-museum-Guider-GPT/museum-ai-guide/contracts/` |
| 数量 | 7 份（扁平） | **30 份**（10 域子目录） |
| 定位 | **编排骨架契约** —— 全项目跨进程消息的**唯一真相源** | 本实现的**服务间契约** —— **待收敛，不得作为对外口径** |
| 强制力 | `npm test` 40 项 + Golden Set 反路线回退校验 | 本实现自带契约校验 |
| 边界声明 | 对侧 `README.md` | 本文件 |

**使用规则（10 总表 裁决 36）**：

1. **可继续用**：本区承载本实现内部更细的域模型（知识实体、CMS 问题队列、运维备份等），这些在 A 区**本就不打算收录**——属合理分工，不是分叉。
2. **不可对外引用**：与本区同名的 A 区契约，**对外一律引 A 区**（协议文档 `04`/`06` 附录 A 收录的也是 A 区）。
3. **分叉即收敛**：两区同名契约出现定义冲突时，**A 区优先**；本区须按 §3 收敛，不得静默分叉。

### 2.1 同名但定义不兼容的 3 份（**迁移前状态 · 已于 2026-10-15 收敛，见 §6**）

| Schema | A 区（权威） | B 区（本目录） | 收敛要求 |
|---|---|---|---|
| `events/event-envelope` | 有 **`turn_id` + `seq`**；`type` = `命名空间.动作`；`source` 封闭枚举 | **无 `turn_id` / `seq`**；`event` 自由字符串 | **补齐 `turn_id` + `seq`**（回放与并发终端去重的关键，不可省）。本区的 `schema` 版本常量属**增量**，可保留 |
| `agent/agent-request` | 内联 `context` + `mode` + `budget_ms` | 引用 `context_snapshot_id`；输入 `input{type,text,language}` | 以 A 区结构为准；本区 `input.type` 多模态枚举（voice/text/touch/vision/system_event）**有参考价值**，建议反向提案给 A 区 |
| `interaction/interaction-plan` | **2D 语义**：`clips[].clip_id` / `emotion_tag` / `gaze_variant` / `camera_direction` | **3D 遗留语义**：`cues[].gesture` / `emotion` / `gaze_target` | 🔴 **必须改写** —— 见 §2.2 |

### 2.2 🔴 路线回退风险点（**迁移前状态 · 已处置，见 §6**）

本目录 `interaction/interaction-plan.schema.json` 使用 `gesture` / `emotion` / `gaze_target`
（枚举含 `point_left` / `show_screen` / `count` / `compare` 等骨骼式动作），
**正是 `museum-realtime/CONTRACTS.md` §2 规则二与 `10 总表` 裁决 17/36 明令禁止的 3D 遗留字段集**。

`10 总表` §11.2 已把「`additionalProperties: false` → 3D 遗留字段被契约测试直接拦下」列为
**机制级防回退保障**；本区该文件**当前绕过了这道保障**。

**处置**：

- 本文件**在改写完成前不得被任何对外文档、报价或验收引用**；
- 改写方向：`gesture`/`emotion`/`gaze_target` → `clip_id` 白名单 + `emotion_tag` + `gaze_variant` + `camera_direction`（对齐 A 区 `avatar-command` / `interaction-plan`）；
- 改写后须补一条与本区测试同等强度的**反路线回退校验**（禁止 3D 遗留字段）。

### 2.3 本区内部重名（提示）

`bundle` 在 `knowledge/` 与 `ops/` 各有一份（语义不同）。因分属不同域、`$id` 不同，**不构成冲突**，
但引用时**必须带域前缀**（`knowledge/bundle` ≠ `ops/bundle`）。

---

## 3. 收敛待办（**迁移前清单** —— 第 1–4 项已于 2026-10-15 完成，见 §6）

| # | 待办 | 优先级 | 状态 |
|---|---|---|---|
| 1 | 改写 `interaction/interaction-plan` 为 2D 语义 + 补反回退校验 | **P0** | ✅ **已完成**（旧定义移入 `legacy/interaction-plan-3d`） |
| 2 | `events/event-envelope` 补齐 `turn_id` + `seq` | **P0** | ✅ **已完成**（已对齐 A 区原文） |
| 3 | `agent/agent-request` 对齐 A 区结构（或反向提案多模态枚举） | P1 | ✅ **已对齐 A 区**；多模态枚举**仍为待办**（须走 A 区反向提案） |
| 4 | 修正本实现 `README.md` 的路线表述（UE5 MetaHuman → 2D 实时视频 + AIGC 形象） | **P0** | ✅ **已完成** |
| 5 | 其余 27 份：确认确属「本实现内部、A 区不收」 | P2 | ⏳ 无需改动，仅需在 §1 清单里保持可查 |
| 6 | **`legacy/` 三个消费者迁移**（2D Director / clip 白名单 / A 区轮次序号分配器）→ 迁移完成才可删除 legacy | **P0** | ⏳ **当前唯一实质待办**（见 `legacy/README.md` 退出条件） |
| 7 | 可信 Context → A 区 `agent-request` 适配（含权限、重放测试） | P1 | ⏳ 同上，`agent-request-snapshot` 的退出条件 |

---

## 4. 变更流程

与 A 区同规则（加字段须放开 `additionalProperties`；改语义等同删+加，须双轨；删字段须有消费者清单）。

> **跨区修改**：任何一方改动与 A 区同名的契约，**必须先回到本文件 §2.1 重新判定**，
> 并在两区 README 各留一行记录。禁止「只改一边、两边静默分叉」。

---

## 5. 与上位文档的关系

本区**不是**以下文档的来源，请勿混淆：

| 上位文档 | 收录的是 |
|---|---|
| `04.Museum Context Protocol V1.0` **附录 A** | **A 区**（事件与状态） |
| `06.Museum Agent Skills & Tool API Spec V1.0` **附录 A** | **A 区**（Agent / Avatar / Interaction） |
| `10.开发路线与周期任务总表 V3.0` §11.2 / §14 | **A 区**（7 份冻结契约） |
| `17.算力架构与设备适配方案` §8.3 | **A 区**（`deployment-profile` 待落） |

## 6. 2026-10-15 收敛实施记录（覆盖上文初始待办状态）

三份同名冲突定义已对齐 A 区原文；其余四份权威副本置于 `canonical/`。
当前共 37 份 schema：七份 A 原文副本、三份独立身份的 legacy 隔离定义、其余 27 份内部域定义。
上文 §2.1/§2.2 的 B 区差异描述作为迁移前记录保留；当前同名路径已无这些差异。
旧消费者仍显式走 legacy 双轨，不能据此宣称现有服务已完成跨区接入。
反回退检查、七份跨区一致性测试及嵌套语音轮次校验已加入；详见 `../docs/contract-convergence.md` 和 `legacy/README.md`。

### 2026-10-15 · 收敛第二批

新增可信 Context → A 请求桥接及 2D 回复/Interaction Plan 白名单投影。
显式启用的 `/v2/agent-events` 收发 A 信封，响应 seq 使用协调器通过 `X-Response-Seq` 传入的预留槽位；
不增加本地序号分配器，也不更改冻结 schema。旧 API/WebSocket 继续双轨。
支持范围、拒绝行为与 A 侧待接事项见 `../docs/canonical-agent-bridge.md`。

### 2026-10-15 · A 侧消费接入完成第一版

A ConversationSkeleton 新增 HttpAgentAdapter，按本区 `/v2/agent-events` 约定预留 response seq，
并验证轮次/token、信封关联、语音片段与 2D 字段。冻结 schema 未改动。
Node→Python loopback 联调通过；真实语音与播放器仍待接入。
说明与报告见 A 区 `docs/agent-http-adapter.md`、`docs/evaluation/agent-bridge-http.json`。

### 2026-10-15 · A 区素材消费门禁

A 区新增内部素材目录及 ReviewedAvatarAdapter，按冻结 avatar-command 消费，不改跨区 schema。
B 的 null clip 可使用 A 已审核默认素材；目前真实目录为空，仍不能宣称完整播放器已上线。
校验软件与记录型 presenter 联调已通过，见 A 区 `docs/reviewed-avatar.md`。

### 2026-10-15 · A 区浏览器视频宿主

A 区新增 HtmlVideoPresenter，消费已授权字节并在真实首帧后确认；七份冻结消息未变。
Chrome 本地解码与取消验证通过，正式 Node→浏览器桥接、真实素材与语音仍待接入。
详见 A 区 `docs/html-video-presenter.md`。

### 2026-10-15 · A 区本机宿主桥接

A 区增加认证的 Node→浏览器通道，内部消息继承 A 信封且由协调器预留回复 seq，不改冻结 schema。
真实浏览器首帧、停止、撤销和断线验证已通过；ASR/TTS、真实素材与现场验收仍待接入。
详见 A 区 `docs/browser-host-bridge.md`。

### 2026-10-16 会话生命周期

A 区编排器新增 recover()/close()，复用 avatar-command reset 与既有状态迁移，不新增跨区字段、不改七份冻结契约。B 区协议实现不变；Node→Python 已审核素材集成回归通过。

2026-10-16 浏览器生命周期补充：宿主终止只影响本地资源管理，不改变跨区字段或七份冻结契约。关闭等待服务端端口释放，关闭后拒绝新播放；Chrome 本机链路验证通过。

### 2026-10-17 本机联调入口

A 区新增本机组装入口，复用既有 /v2/agent-events、Resolver 会话和审核视频协议；不改变七份冻结契约或 B 区接口。HTTP 入口不创建或覆写 canonical context，不执行设备动作。

2026-10-17 流式 ASR：A 区复用既有 asr.partial/asr.final/asr.error 信封和统一轮次序号；本地 provider/PCM 接口不作为 A→B 新协议。识别失败不发 agent.request；七份冻结 schema 和 B 区接口不变。

2026-10-18 流式 TTS：A 区复用 speech-segment 与 tts.segment/tts.error 信封及统一序号；24kHz PCM 与 generation 播放确认仅为进程内注入接口，七份冻结 schema 与 B 区接口不变。首音标记等待 played 确认，停止确认同时覆盖声画。

2026-10-18 豆包供应商接入：seed-tts-2.0 SSE 解析与 PCM 转换属于 A 区内部 transport；供应商凭据、原始响应与音频不进入 A→B 消息，七份冻结契约不变。

2026-10-18 用户TTS设置：供应商选择、模型/音色/endpoint及凭据属于本机管理配置，不进入A→B事件；仅将选定供应商的规范化PCM交付现有TTS适配器，七份冻结契约不变。

2026-10-18 浏览器音频：内部host-messages增加audio.chunk/probe/drain/stop和对应回执，继续复用冻结event-envelope与协调器seq。PCM仅在A区本机宿主传输，不携带供应商凭据；A→B七份冻结schema不变。

2026-10-18 麦克风检测：浏览器内16kHz PCM帧与流式ASR本地格式一致，但本批不新增音频上传协议、不向A→B发送采集内容；七份冻结契约不变。

- 2026-10-18：A 新增用户自选模型的兼容 ASR 后端（录音结束后 multipart WAV 转写），本机会话支持注入 ASR；增加超时、取消、输入/响应限额及 PCM→ASR→Agent→播放集成验证。浏览器 ASR 配置和语音提交尚未接线，未调用真实云端。七份 canonical schema 保持冻结。

- 2026-10-18：设置页新增独立 ASR 地址/模型/密钥及主动发送录音识别，支持取消、限额和密钥私有保存。本机会话可读取 asrConfigPath。193 项测试与 Chrome 桌面/手机合成音频验证通过；导览会话的浏览器语音入口仍待接线，未验证真实云端。

- 2026-10-19：浏览器点击说话→已配置 ASR→Agent→TTS/视频闭环完成；CLI 新增 --asr-config，支持识别阶段取消、下一轮恢复、一次性录音凭据和重复提交拒绝。内部 host schema 扩展 microphone 消息；七份 canonical schema 未改。196 项回归及 Chrome 合成音视频验收通过，真实云端和现场设备待验收。

- 2026-10-19：新增 local:check 离线交付预检，检查审核素材全量哈希/有效期、Agent 模式与私有 ASR/TTS 配置，输出脱敏 JSON 并保留真实验收待办。不启动服务、不调用模型；生产素材目录为空时明确失败。新增 4 项测试；七份 canonical schema 未改。

- 2026-10-19：按产品决定，新 ASR/TTS 配置默认腾讯云语音；新增原生 SentenceRecognition / TextToVoice 与 TC3 后端签名，设置页支持私有 SecretId/SecretKey。保留豆包及兼容服务、旧配置不迁移；补充供应商/账号切换、取消和 Chrome 合成音视频验证。未调用真实腾讯云账号，七份 canonical schema 未改。

- 2026-10-21：按产品复核顺序恢复可信基线：CLI关闭等待已接受的打断/恢复，避免停播确认与退出交叉；计时从ASR前开始，新增同一浏览器单调时钟的录音停止→输出确认指标及turn相关性，明确非产品Gate。内部host schema新增可选计时字段，七份canonical schema不变。

- 2026-10-21：推进单点位纵切装配：标准Agent进程新增AGENT_ENABLE_CANONICAL=1显式开启A契约路由并补齐context.read；新增可信Resolver会话准备CLI，创建/选择均走权限网关与revision CAS。默认关闭、无设备权限扩张、不导入演示资料；真实腾讯云凭据及正式形象素材仍待提供，未宣布真实验收。

- 2026-10-21：补齐游客端反馈：ASR完成即显示问题，已验证语音计划按segment_id关联浏览器输出时钟确认后才显示字幕；取消、停播及租约失效清理，旧轮次不得覆盖新轮次。增加有界canonical UI进度消息与可选音频segment_id，七份冻结canonical schema未改；真实口型/云账号/完整整场验收仍待完成。
### 2026-10-19 · realtime 事件消费者迁至 A 信封（legacy 1/3）

`museum_realtime/protocol.py` 不再产出 `legacy/realtime-event-envelope`，改用
`contracts/events/event-envelope.schema.json`（与 A 区逐字一致）。冻结 schema 未改动。

- 序号所有权收敛到 `museum_realtime/sequencing.py::TurnSequencer`：信封 `turn_id` 为整数
  （0 = 系统级），payload 内原同名内部 id 改名 **`turn_ref`**。
- 发送水位与接收判定分离：上行控制帧同为 `turn_id=0`，若共用一个计数器，第二条连接
  必然被判乱序。
- 打断：未 `close_turn` 就开新轮 → `turn_already_open`(409)，不静默接管。
- 回放：`TurnSequencer.order` 重排并点名 `duplicate` / `gap`，缺口不静默补齐。
- 事件 `error` → `system.error`（旧名缺命名空间，被冻结信封拒绝）。

验收：`services/museum-realtime/tests/test_sequencing.py` 14 项 +
`test_realtime.py` 34 项；B 区全量 **542 passed / 4 skipped**（`museum-ops` 3 项为
Windows 平台缺口，见下）。

`legacy/realtime-event-envelope` 定义保留一个迭代后删除；另两份 legacy 仍未迁。

### 2026-10-19 · Windows 平台缺口（非本次改动引入）

- `museum-ops` 包安装 `Path.rename` 到已存在目录 → `WinError 5`（POSIX 语义假设）。
- `museum-ops` zip 条目 `a\escape` 在 Windows 被当目录分隔符 → 解压结构不符。
- `museum-ops` sqlite WAL 备份恢复 → `WinError 32` 文件占用。

以上三项在 Linux 上通过、Windows 上失败，属平台迁移欠账，未在本批修复。
