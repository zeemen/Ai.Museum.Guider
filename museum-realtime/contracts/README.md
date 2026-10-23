# 契约区边界说明 · A 区（编排骨架契约 · **权威**）

> **本目录 = 全项目跨进程契约的唯一真相源（source of truth）。**
> 本文件是**边界声明**，不是新契约。契约本体是 8 份 `*.schema.json`，语义总览见上级 `../CONTRACTS.md`。

- 归属：`museum-realtime/`（W1 Conversation Skeleton）
- 上位依据：`04.Museum Context Protocol V1.0`（**附录 A**）、`06.Museum Agent Skills & Tool API Spec V1.0`（**附录 A**）、`01 V3.2`、`B02`、`10 总表`
- 冻结级别：**v0.1 · W1 冻结**（`interaction-plan` 为 W8 定稿，W1 先占位）

---

## 1. 本区管什么（范围）

本区只定义**跨进程 / 跨服务的编排层契约**——即「谁在什么时候、以什么形状，把什么交给谁」。

| # | Schema | 作用 | 消费者 |
|---|---|---|---|
| 1 | `event-envelope.schema.json` | 一切 WS / 内部总线消息的**唯一外壳**（含 `turn_id` + per-turn `seq`） | 全部 |
| 2 | `turn-state.schema.json` | Turn-taking 状态模型（12 态 + W1 五态粗投影） | Realtime / Avatar / UI |
| 3 | `speech-segment.schema.json` | 流式语音片段（口语化 + 动作 + 视线 + 情绪） | TTS / Avatar / UI |
| 4 | `agent-request.schema.json` | Realtime → Agent 请求（含内联 Context Snapshot + 首响预算） | Agent |
| 5 | `agent-response.schema.json` | Agent → Realtime 回复（答案 + 可执行计划） | Realtime |
| 6 | `avatar-command.schema.json` | **Avatar Adapter 唯一指令契约**（2D 语义：`clip_id` / `emotion_tag` / `gaze_variant` / `camera_direction`） | Avatar |
| 7 | `interaction-plan.schema.json` | Interaction Director 输出（Speech / Avatar / UI / Timing 一致编排） | Realtime / Avatar / UI |
| 8 | `deployment-profile.schema.json` | **部署档位**（DP-A/B/C/D + 适配器装配 + 16 轴体验差异 + 许可状态）；配置实例在 `../config/deployment-profiles/` | Realtime 编排层 / 交付与报价 |

**本区的三条不变量**（详见 `../CONTRACTS.md` §2）：

1. `event-envelope` 是唯一外壳，`seq` 是 **per-turn** 的（不得全局自增）；
2. Avatar **只认 `clip_id`，不认骨骼** —— 契约中**不存在** `gesture` / `emotion` / `gaze_target`；
3. 状态机跑 12 态，W1 消费者只看 5 态。

---

## 2. 本区不管什么（边界）

以下**不属于**本区，请勿在此新增：

| 不属本区 | 应落在 | 原因 |
|---|---|---|
| 知识库 / 展品 / 实体 / 来源 / 断言的数据模型 | `05 Knowledge & Evidence Engine 技术规格` + 实现侧 | 域内数据模型，不是跨进程消息 |
| CMS 运营（问题队列 / 发布 / 备份）的内部结构 | CMS 服务实现侧 | 服务私有形状 |
| Tool Gateway 的工具注册表 / 权限模型 | `06` + 实现侧 | 工具层契约 |
| 遥测与看板的事件明细 | 实现侧（仅外壳复用 `event-envelope`） | 分析域内部形状 |
| 部署档位（DP-A/B/C/D）的能力矩阵 | ⏳ **本区待收录，见 §4** | 新增契约，尚未落 |

---

## 3. 与「B 区」的关系（**必读**）

仓库内**同时存在两套** `contracts/`，各自标注、并行不悖：

| | **A 区（本目录）** | **B 区** |
|---|---|---|
| 路径 | `museum-realtime/contracts/` | `Ai-museum-Guider-GPT/museum-ai-guide/contracts/` |
| 数量 | **8 份**（扁平 `.schema.json`） | **34 份**（10 个域 + `canonical/` 7 份本目录副本）+ **3 份** `legacy/` 隔离定义 |
| 定位 | **编排骨架契约** —— 全项目跨进程消息的唯一真相源 | **该并行实现的服务间契约** —— 域内细节自留，跨进程口径已对齐本区 |
| 版本取向 | draft-07；`$id` = `museum-ai-guide.local` | 2020-12；`$id` = `museum-ai.local`，每份带 `"schema": "..."` 版本常量 |
| 强制力 | `npm test` **125 项**（含 27 项档位契约测试）+ Golden Set 反路线回退校验 | 该实现自带的契约校验 + **2D 边界校验**（拦截嵌套 3D 字段） |
| 边界声明 | 本文件 | 对侧 `README.md` |

**判定原则（10 总表 裁决 36）**：

- **对外口径 / 协议文档（`04`、`06` 附录 A）/ 交付验收 → 一律以 A 区为准。**
- B 区可继续承载其实现内部的服务间细节（域模型更细、字段更多），但其**同名契约不得直接对外引用**。
- 两区出现分叉时，**A 区优先**；B 区要么向 A 区收敛，要么走 §5 变更流程。

### 3.1 同名契约：**已收敛**（A 区为准）

| Schema | 差异要点（收敛前） | 判定与结果 |
|---|---|---|
| **`event-envelope`** | B 区原缺 **`turn_id` + `seq`**；`type` → `event`；`ts` → `timestamp` | **A 区为准。** B 区已**逐字对齐本区**（保留本区 Draft-07 与 `$id`）；旧定义移入其 `legacy/realtime-event-envelope` |
| **`agent-request`** | B 区原用 `context_snapshot_id` **引用**替代内联；输入为 `input{type,text,language}` | **A 区为准。** B 区已对齐本区；旧定义移入 `legacy/agent-request-snapshot`。其 `input.type` 多模态枚举（voice/text/touch/vision/system_event）**有参考价值**，如需保留应走 §5 **反向提案** |
| **`interaction-plan`** | B 区原为 **3D 遗留语义**（`cues[].gesture` / `emotion` / `gaze_target`） | **A 区为准，且 B 区已改写** —— 同名路径已替换为本区 **2D 语义**；旧定义移入 `legacy/interaction-plan-3d`（退出条件 = 2D Director + 素材白名单替换全部消费者）。见 §3.2 |

### 3.2 路线回退：**已处置**（原 36-a 红级已降级）

`10 总表` §11.2 把 **「`additionalProperties: false` → 3D 遗留字段会被契约测试直接拦下」**
列为**从机制上防止路线回退**的保障。B 区原 `interaction-plan` 使用了
`gesture` / `emotion` / `gaze_target`，**绕过了这道保障**（定为红级 36-a）。

**现状（2026-10-15 第一批收敛后）**：

- ✅ B 区同名路径已替换为 A 区 2D 语义（可逐字比对）；
- ✅ 旧定义未删除，移入 `legacy/` 并**登记消费者与退出条件**；
- ✅ B 区新增 **2D 边界校验**：按 Draft-07 校验冻结原文，并检查嵌套 `speech-segment`、轮次一致性、`segment_id` 唯一性，**递归阻止旧动作字段经开放对象槽位泄漏**；
- ✅ 一致性由**测试**守护（缺 A 目录时**明确失败，不跳过**）。

> **⚠️ 尚未完成的最后一环**：`legacy/interaction-plan-3d` 的**消费者替换**（终端切换到 `/v2` 后停用 `/v1` 的 `interaction` 字段）。
> 迁移完成前，`legacy/` 输出**不得**发给本区播放器，**不得**把 `gesture` 自动映射为未经审核的视频 `clip_id` ——
> 该红线 **2026-10-19 起由代码强制**：B 区出口守卫 `assert_plan_has_no_clips`（409）+ schema tripwire 测试。

### 3.3 三份 legacy 消费者迁移：全部达成退出条件（2026-10-19）

B 区 `contracts/legacy/` 的三份隔离定义各有独立退出条件，本区复核口径如下：

| legacy 定义 | 对应本区契约 | 退出条件 | 状态 |
|---|---|---|---|
| `realtime-event-envelope` | `event-envelope` | 迁至 A 会话/轮次序号分配器 + 打断/乱序/回放验收 | ✅ **已完成** |
| `interaction-plan-3d` | `interaction-plan` | 2D Director、素材白名单与播放器替换全部消费者 | 🔒 **守卫已立**（出口 clip 红线代码化 + 2D 计划服务形态 `respond_with_plan`；替换待终端切换） |
| `agent-request-snapshot` | `agent-request` | A 请求到可信 Context Resolver 的适配 + 权限与重放测试 | ✅ **已完成**（第三批：重放指纹登记修复 + 4 项重放测试；legacy 定义保留至 `/v1` 下线） |

**裁决 36-a 的三份 legacy 退出条件全部达成**——剩余动作只有一项且依赖外部：
终端切换到 `/v2` 后停用 `/v1` 的 legacy 字段（`interaction` 与 `museum-agent-request/1.0`
入参），属语义迁移，随终端切换批次执行。

**架构确认（第二批）**：本区的 2D Director 三件套已齐——`skeleton.js`（消费 agent-response
装配 avatar-command）+ `ReviewedClipCatalogue`（人工审核素材白名单）+ `reviewed-avatar.js`
（播放器桥接）。legacy 3D 的替换条件已具备，剩余为终端切换动作。

`realtime-event-envelope` 这条的验收要点（B 区实现侧）：

- B 区 `museum_realtime/protocol.py` 已改为**只**产出本区 `event-envelope`（`turn_id` 整数 + `seq` + `type` 命名空间 + `source` 闭合枚举）；
- 序号所有权收敛到 `TurnSequencer` 单一模块，**发送水位与接收判定解耦** —— 否则上行控制帧与服务端系统事件同为 `turn_id=0` 时会互相顶飞；
- 内部轮次 id 已改名 **`turn_ref`**，与本区信封的整数 `turn_id` 不再同名不同义；
- 事件 `error` → **`system.error`**（旧名不满足 `^[a-z_]+\.[a-z_]+$`）。

> **该定义仍保留一个迭代**（无消费者），到期后按 §5 变更流程删除。

---

## 4. 待收录（本区 backlog）

| # | 契约 | 来源 | 状态 |
|---|---|---|---|
| 1 | `deployment-profile.schema.json` | `17.算力架构与设备适配方案 §8.3`（裁决 34 落地） | ✅ **已落**（2026-10-18）—— 本目录第 8 份，`npm test` 含 27 项档位测试 |

---

## 5. 变更流程

本区契约**冻结后**的修改，一律走上级 `../CONTRACTS.md` §3 的变更流程
（提案 → 影响面评估 → 修订 Schema → 更新冻结级别 → 通知实现方 → 双轨兼容期 → 删旧字段）。

- **加字段**：`additionalProperties: false` 会直接拦下，须同步放开并说明理由；
- **改语义**：等同删字段 + 加字段，必须双轨；
- **删字段**：仅在有消费者清单证明无人读取时允许。

> **跨区修改**：任何一方改动与本区同名的契约，**必须先回到本文件 §3.1 重新判定**，
> 并在两区 README 各留一行记录。禁止「只改一边、两边静默分叉」。

---

## 6. 校验

```bash
cd museum-realtime
npm test          # 125 项：Schema 正/反例 + 档位契约 27 项 + 状态机 + R0 端到端 + Golden Set 14 项
```

`test/contract.test.js` 把 Skeleton 跑出的**每一条 Envelope** 逐一送检 —— 等于给整条链路加了一道协议防火墙。
`test/golden-set.test.js` 对评测资产做同样的结构 / 覆盖度 / **反路线回退**三件事。

### 2026-10-15 · B 区收敛第一批

B 区三个同名冲突路径已替换为本区原文，另四份副本位于 B 区 `contracts/canonical/`；
七份副本均纳入跨区一致性测试。本区冻结 schema 未改动。
B 旧消费者显式迁入 `contracts/legacy/` 双轨；其现有 API/WebSocket 尚未完成 A 协议接入。
消费者清单与后续退出条件见 B 区 `contracts/legacy/README.md`，实施边界见 B 区 `docs/contract-convergence.md`。

### 2026-10-15 · B 区可信 Context 与 2D Agent 桥接

B 区新增只读桥接器及显式启用的 `/v2/agent-events`，以本区冻结信封承载 agent-request / agent-response；
本区 schema 未改动。HTTP 响应 seq 必须由 A 协调器预留并通过 `X-Response-Seq` 传入（请求 seq+1），
A 侧 HTTP adapter 与取消/迟到响应消费尚待实现。当前仍不可宣称完整实时链路已接通。
详见 B 区 `docs/canonical-agent-bridge.md`。

### 2026-10-15 · A 侧 HTTP adapter 接入

A 协调器已接入 B 的显式 HTTP 入口，发出完整 agent-request，并从唯一 SeqAllocator 预留回复槽位。
取消、迟到回复与语音片段关联加入消费门禁；冻结 schema 未更改。
Node→Python loopback 联调通过，ASR/TTS/Avatar 仍为 Mock。详见 `../docs/agent-http-adapter.md`。

### 2026-10-15 · 2D 素材消费边界

新增本地内部 `avatar/clip-catalogue.schema.json`，不改变本区七份冻结契约。
ReviewedAvatarAdapter 消费规范 avatar-command，校验审核状态/文件内容并使用代次停止确认；
原 Mock 的 turnId 保留内部兼容，编排出口使用 turn_id。详见 `../docs/reviewed-avatar.md`。
真实目录为空，审核门禁软件通过不等于真实素材或播放器验收。

### 2026-10-15 · 浏览器视频宿主

新增本地 HtmlVideoPresenter 实现现有 presenter 接口，未改七份冻结消息 schema。
已通过真实 Chrome 首帧/停止/取消与桌面、手机尺寸验证，正式跨进程宿主桥接尚待实现。
详见 `../docs/html-video-presenter.md`。

### 2026-10-15 · 本机浏览器宿主桥接

新增内部 `avatar/host-messages.schema.json`，继承 A 信封，定义受控浏览器字节、首帧、停止与租约消息。
七份冻结 schema 未变；请求和回复 seq 仍由协调器唯一分配。107 项测试和真实 Chrome 桥接验证通过。
详见 `../docs/browser-host-bridge.md`，不可将临时合成视频验证等同现场验收。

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
