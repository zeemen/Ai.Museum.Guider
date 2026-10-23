# museum-realtime（W1 Conversation Skeleton）

Museum AI Guide 的**实时对话骨架**——W1 的「契约先行 + Mock 先行」交付物。

> 一句话：**在任一口型引擎档位与商用 AIGC API 到位之前，先把整条链路的"形状"钉死。**
> 所有外部依赖（ASR / Agent / TTS / 口型引擎 / 形象播放器）都在 Adapter 后面，
> 现在是 Mock，将来逐个换成真家伙，**编排层与契约层零改动**。

- 对应任务：B04 **Task 001–024**（**5 周基线 = Week 1**；12 周延期预案下为 W1–W2）
- 对应 Gate：**UX-G0 / W1 Gate** — TTFMA P95 < 2.5s、Barge-in < 400ms、连续 5 轮无崩溃
- 零依赖、零构建：只需 Node ≥ 20，无 `node_modules`

---

## 快速开始

```bash
cd museum-realtime
npm test          # 173 项（契约正反例 + 档位 27 项 + Model Gateway 33 项 + 自然度评分 15 项 + 状态机 + R0 端到端 + Golden Set 14 项）
npm run demo      # 打印 R0 全链路事件轨迹 + 时延报告
npm run golden    # 打印 Golden Conversation Set 覆盖报告 + 校验结果
npm run profile   # 列部署档位清单（DP-A/B/C/D）与体验差异
npm run providers # 列 LLM provider 注册表（换模型只改 config，不改业务代码）
npm run eval      # 跨 provider 横向评测（无密钥自动退到 mock，报告标注口径）
npm run score     # 自然度评分：--template 出空白表；给评分文件出 Gate 报告（退出码 0/1/2/3）
npm run score:venue # 整场走查评分（19 侧）：五阶段 + F/L/E 逐条 + na 声明检查（退出码 0/1/2/3）
```

> 自然度评分口径（门槛 / 场级 P10 聚合 / 否决事件词表）见根目录 `25.自然度评分行为锚定与反例样本集 V1.0.md`；
> 判据本体见 `18` V1.2。**评分器不做审美判断**，只按门槛算 pass / fail / review_required。

`npm run demo` 实测输出（本机跑通）：

```
Turn 1: TTFMA=144ms  TurnDetection=1ms  Agent=81ms  TTS首音=62ms
Turn 2: TTFMA=151ms  TurnDetection=0ms  Agent=89ms  TTS首音=62ms  BargeIn=26ms  (已打断)

TTFMA  P50=144ms  P95=151ms  → W1 Gate (<2500ms): PASS ✅
Barge-in P95=26ms            → W1 Gate (<400ms): PASS ✅
```

---

## 目录结构

```
museum-realtime/
├── CONTRACTS.md                      契约冻结总览（先读这个）
├── contracts/                        8 份 JSON Schema（7 份 W1 冻结 + 1 份档位契约）
│   ├── README.md                         ★ 契约区边界说明（A 区 = 权威 / 与 B 区的关系）
│   ├── event-envelope.schema.json        一切消息的外壳
│   ├── turn-state.schema.json            12 态 + W1 五态粗投影
│   ├── speech-segment.schema.json        流式语音片段（2D 语义）
│   ├── agent-request.schema.json
│   ├── agent-response.schema.json
│   ├── avatar-command.schema.json        Avatar Adapter 唯一指令
│   ├── interaction-plan.schema.json      Interaction Director 输出（W8 定稿）
│   └── deployment-profile.schema.json    ★ 部署档位（DP-A/B/C/D · 体验差异必填）
├── src/
│   ├── contract/
│   │   ├── validate.js               极简 JSON Schema 子集校验器（零依赖）
│   │   └── envelope.js               Event Envelope 工厂 + per-turn Seq 分配
│   ├── turn/
│   │   └── turn-state-machine.js      Turn-taking Engine（12 态）
│   ├── golden/
│   │   └── golden-set.js             ★ Golden Set 加载 + 校验 + 覆盖报告
│   ├── adapters/                     ← 换真家伙的地方，只改这几个文件
│   │   ├── mock-asr.js
│   │   ├── mock-tts.js
│   │   ├── mock-agent.js
│   │   └── mock-avatar.js            Mock Avatar Player（2D 素材层）
│   ├── runtime/
│   │   ├── cancellation.js           CancellationToken + Registry
│   │   ├── deployment-profile.js     ★ 档位解析 + 适配器装配（反静默回退）
│   │   └── skeleton.js               ★ 编排层（ConversationSkeleton）
│   ├── gateway/                      ★ Model Gateway（多提供商接入，08 §二十九/三十）
│   │   ├── registry.js               注册表校验 + 实例解析 + 能力门禁
│   │   ├── dialects.js               openai / dashscope / mock 三方言的报文与归一化
│   │   ├── model-gateway.js          统一 generate/stream/embed/rerank/vision（重试·转移·事件）
│   │   └── eval.js                   跨 provider 横向评测（成功率/P50/P95/内容漂移）
│   ├── metrics/
│   │   └── latency-logger.js         T0–T7 里程碑 + TTFMA/Barge-in 报告
│   └── r0-demo.js                    端到端演示入口
├── config/
│   ├── deployment-profiles/          DP-A / DP-B / DP-C / DP-C-cpu / DP-D
│   └── model-providers.json          ★ provider 声明式注册表（+ .schema.json）
├── golden/                           ← 评测资产（受控，见 12 号文档）
│   ├── gc-v1.0.jsonl                 Golden Conversation Set（122 组 × 420 轮）
│   ├── anchors.json                  12 个展品锚点（占位，待馆方资料替换）
│   └── avatar-samples.json           B02 §136 六段形象视频样本
└── test/                              158 项（node --test test/*.test.js）
    ├── turn-state-machine.test.js    9 项
    ├── contract.test.js              11 项
    ├── r0-demo.test.js               6 项
    ├── golden-set.test.js            14 项（结构 / 覆盖度 / 反路线回退）
    ├── clip-catalogue.test.js        23 项
    ├── html-video.test.js            7 项
    ├── http-agent.test.js            28 项
    ├── deployment-profile.test.js    27 项（档位契约正反例 / 全档装配 / 反静默回退）
    └── model-gateway.test.js         33 项（声明式切换 / 反静默回退 / 方言报文 / SSE / 横评）
```

---

## R0 场景（已跑通）

```
用户："你好"        → AI listening → AI 开始说话
用户："停一下"      → 数字人立即停止 → 重新 Listening
```

`src/runtime/skeleton.js` 里的实际链路：

```
Visitor
  → MockAsr            （asr.partial … asr.final）
  → TurnStateMachine   （voice_start → speech_continue → silence → eot）
  → MockAgent          （agent.request → agent.response）
  → MockAvatarPlayer   （avatar.event: start_speaking / stopped）
  → MockTts            （tts.segment，流式，首音即 TTFMA 落点）
  → UI / 字幕
```

打断时：`barge_in` → `CancellationToken.cancel()` → Avatar `stop_speaking` → `cancel_ack` → `AI_INTERRUPTED` → `turn_closed` → 回到 `NO_SPEECH`。

---

## 十二态状态机

| # | 状态 | W1 粗投影 | 说明 |
|---|---|---|---|
| 1 | `IDLE` | IDLE | 未激活 |
| 2 | `NO_SPEECH` | LISTENING | 已激活、无语音 |
| 3 | `USER_STARTING` | LISTENING | 人声起始 |
| 4 | `USER_SPEAKING` | LISTENING | 用户说话中 |
| 5 | `USER_PAUSING` | LISTENING | 用户停顿（可能没说完） |
| 6 | `USER_FINISHED` | THINKING | 语义 EOT 判定说完 |
| 7 | `AI_THINKING` | THINKING | 检索/生成中 |
| 8 | `AI_SPEAKING` | SPEAKING | AI 说话（含口型/动作） |
| 9 | `USER_BARGE_IN` | INTERRUPTED | 检出用户打断 |
| 10 | `AI_INTERRUPTED` | INTERRUPTED | AI 已收口停止 |
| 11 | `RECOVERING` | LISTENING | 用户纠错后恢复（"不是问这个"） |
| 12 | `ERROR` | IDLE | 异常兜底 |

- **非法迁移一律被拒绝并保持原状态**（返回 `{ok:false}`，不抛异常）；
- 每次迁移输出一条 `turn.state_changed` Event Envelope —— **状态变化本身就是契约事件**，可回放、可观测。

---

## 把 Mock 换成真家伙

| 现在（Mock） | 将来（真实） | 替换文件 | 阻塞条件 |
|---|---|---|---|
| `MockAsr` | 流式 ASR（FunASR / 讯飞 / 云厂商） | `src/adapters/mock-asr.js` | — |
| `MockAgent` | Museum Supervisor + Skill Router | `src/adapters/mock-agent.js` | 知识底座 |
| `MockTts` | 流式 TTS（CosyVoice / 云 TTS） | `src/adapters/mock-tts.js` | — |
| `MockAvatarPlayer` | **口型引擎 SoulX-FlashHead Lite + 2D 播放器** | `src/adapters/mock-avatar.js` | **任一口型引擎档位**（DP-A 4070 8G / DP-B Apple Silicon / DP-C 服务端） |

替换时**不需要动**：`contracts/*`、`turn-state-machine.js`、`skeleton.js`、`latency-logger.js`、全部测试。
——这正是「契约先行」的收益。

---

## Golden Conversation Set（`gc-v1.0`）

W1 另一件「不依赖 GPU」的交付：**122 组 × 420 轮**对话剧本 + 12 个展品锚点 + 6 段形象样本。

它不是「一份给人读的剧本集」，而是**带校验器的受控评测资产**：

| 保障 | 手段 |
|---|---|
| 结构合法 | `test/golden-set.test.js`：组数区间 / 轮数 3–8 / `mode` 与 `avatar` 封闭集 / 锚点有效性 |
| 覆盖达标 | 16 类场景全覆盖且每类 ≥2；六维 / G1–G5、G7 / 15 条 rubric / **4 种行为模式**全覆盖 |
| 反路线回退 | `avatar` 动作必须属 Avatar 指令封闭集；**禁止** `gesture` / `emotion` / `gaze_target` 等 3D 遗留字段 |
| 防锚点垄断 | 任一展品锚点占比 ≤25%（否则馆藏替换后样本失去多样性） |

设计要点：**判定全部落在行为层**（是否纠错、是否拒答、是否有证据、长度、状态与动作时序），不含任何具体史实断言 —— 所以馆方资料交割后只需替换 `anchors.json`，**122 组剧本一字不改**。

详见 `12.Golden Conversation Set 首版 V1.0.md`。

---

## 与上位文档的对应

| 本仓库对象 | 上位依据 |
|---|---|
| 12 态状态机 | B02 §17 + 10 总表裁决 ⑨③（W1 五态 → W8 十二态） |
| 5 态粗投影 | B03 §5 Week 1（IDLE/LISTENING/THINKING/SPEAKING/INTERRUPTED） |
| T0–T7 里程碑与 TTFMA | B02 §24 / §25 / §26（P50 ≤1.2s、P95 ≤2.0s） |
| 延迟预算 | B02 §27 |
| Avatar 2D 字段集 | 06 §151（`clip_id` / `emotion_tag` / `gaze_variant` / `camera_direction`）+ §152（Avatar 不是 Tool） |
| W1 Gate | B03 §5 UX-G0 / B04 Week 1 Gate |
| Golden Set（122 组 × 420 轮） | B02 §131–137 + `12.Golden Conversation Set 首版 V1.0.md` |
| **契约区边界（A 区 = 权威 / B 区 = 并行实现）** | `10 总表` **裁决 36** + 两区 `contracts/README.md` |
| 在整体计划中的位置 | 10 总表 **V3.0 §4.3** · WP01 · B04 Task 001–024 · **5 周基线 Week 1** |

## A → B Agent HTTP 接入（2026-10-15）

ConversationSkeleton 可注入 HttpAgentAdapter，保留默认 Mock 演示；当前 Node 回归 68 项通过。
`npm run test:agent-integration` 可显式运行跨区真实 loopback HTTP 验证（需 B 区 Python 依赖）。
接入配置、序号归属、取消与失败恢复见 [接入说明](docs/agent-http-adapter.md)，
结果见 [联调报告](docs/evaluation/agent-bridge-http.json)。本批尚未替换 Mock ASR/TTS/Avatar。

## 2D 素材审核与播放边界（2026-10-15）

新增审核目录与 ReviewedAvatarAdapter，Node 回归现为 91 项通过。
`npm run test:avatar-integration` 运行 Node→Python→审核目录→记录型 presenter 联调。
[目录](avatar/README.md) 初始为空；[接入说明](docs/reviewed-avatar.md) 和
[联调报告](docs/evaluation/reviewed-avatar-http.json) 明确区分字节校验与实际视频解码验收。

## 浏览器视频宿主（第五批）

新增 [HtmlVideoPresenter](docs/html-video-presenter.md)，实现真实 video 首帧确认、按代次停止与资源释放。
Node 回归现为 98 项通过；真实 Chrome 的桌面/手机尺寸测试通过。
验证使用临时合成 WebM，不改变真实素材目录；正式宿主桥接、真实语音和形象验收仍待完成。

## Node → 浏览器宿主桥接（第六批）

已增加本机认证桥接，审核字节可从 Node 协调器进入真实 Chrome 播放器，并返回首帧/停止确认。
[组装、协议与失败处理](docs/browser-host-bridge.md) 包含启动方式和租约约束。
当前 107 项测试通过，真实浏览器验证覆盖取消、审核撤销、断线及心跳失效；真实语音和形象仍待接入。

### 会话生命周期（2026-10-16）

支持故障后确认复位再恢复监听，以及取消旧请求、丢弃迟到结果和释放播放器资源的终止关闭。详见 [session-lifecycle](docs/session-lifecycle.md)。Node 测试 115/115，跨区 Avatar 集成通过；真实语音与实体设备验收仍待完成。

## 本机联调入口（2026-10-17）

`npm run local -- --help` 查看启动参数。支持明确选择测试 Agent 或 HTTP Agent，在终端文字提问、打断、恢复和退出；浏览器接收已审核视频。启动前校验默认素材，当前正式目录为空时会明确拒绝启动。详见 [启动与操作说明](docs/local-guide.md)。ASR/TTS 仍为 Mock，无真实语音输出。

## 流式语音接入基础（2026-10-17）

新增可注入的流式 ASR 边界：规范化 partial/final、PCM 与结果限额、截止时间、取消和失败恢复。详见 [streaming-asr](docs/streaming-asr.md)。133 项 Node 测试通过；现有 CLI 仍为文字/Mock ASR，真实云识别与语音采集尚未接入，不计作 G2 验收。

## 流式 TTS 接入基础（2026-10-18）

新增供应商 PCM 流→播放确认接口、背压、首音确认、播放完成与停止确认；会话打断/恢复/关闭等待声音和画面共同停止，TTS 失败进入可恢复 ERROR。详见 [streaming-tts](docs/streaming-tts.md)。147 项 Node 测试通过；真实合成服务与声卡输出尚未接入，现有 CLI 仍为 Mock TTS。

## 豆包 TTS 2.0（2026-10-18）

已实现 seed-tts-2.0 官方 SSE 供应商适配与 WAV 试听入口：`npm run tts:doubao -- --help`。见 [豆包配置与试用说明](docs/doubao-tts.md)。158 项测试通过；当前未配置语音 Key，尚未进行真实调用。免费额度需在控制台确认，现有 local CLI 仍默认 Mock TTS。

## 用户自选 TTS 设置（2026-10-18）

`npm run tts:settings` 打开本机配置页，支持豆包2.0或OpenAI兼容语音接口，自行填写模型、音色、API地址和Key，保存后手动生成试听。密钥不回显，换地址不复用旧密钥。详见 [TTS设置](docs/tts-settings.md)。168项测试及Chrome桌面/移动验证通过；文字联调CLI仍为Mock，真实终端音频sink尚待接入。

## 导览浏览器语音输出（2026-10-18）

保存TTS设置后，local启动时传入 `--tts-config` 并在宿主点击“启用声音”，即可将用户选择的服务用于回答播放。新增真实WebAudio排程、输出时钟确认、声画打断和独立租约停音。详见 [浏览器音频](docs/browser-audio.md)。176项测试与Chrome桌面/移动链路通过；真实云声音、实体扬声器与麦克风仍待验收。

## 麦克风采集与本页检测（2026-10-18）

TTS设置页新增麦克风检测，支持授权后采集、输入音量、结束/取消、WAV本地试听和下载。实际AudioWorklet输出16kHz单声道PCM，录音不上传；新增采集模块可供后续ASR桥接。详见 [麦克风采集](docs/microphone-capture.md)。186项测试及Chrome虚拟麦克风桌面/移动验证通过；真实ASR和导览语音触发仍未接通。

录音结束后识别的后端接入与边界见 [Compatible ASR](docs/compatible-asr.md)；浏览器点击说话闭环见 [浏览器语音提问](docs/browser-voice.md)。

交付前可运行 `npm run local:check -- <与 local 相同的参数>`；详见 [离线部署预检](docs/local-preflight.md)。预检不调用模型，退出成功不代表现场验收通过。

语音服务默认策略（2026-10-19）：新配置默认腾讯云 ASR/TTS，保留供应商切换和已有配置，详见 [腾讯云语音](docs/tencent-speech.md)。需在设置页填写 SecretId/SecretKey 并开通对应服务；保存不发起模型请求。

2026-10-21：首响计时与CLI打断/退出顺序已修正；[计时范围与产品指标映射](docs/latency-measurement.md)明确区分服务端处理、浏览器录音停止到输出时钟、实体声画验收。软件指标不作RC1通过依据。

2026-10-21：游客端现可提前显示识别文本，并在对应语音段播放确认后显示字幕；取消/停播会清理字幕并隔离旧轮次。详见[游客实时反馈与字幕](docs/visitor-feedback.md)，该能力不代表流式ASR、逐字字幕或口型验收。

游客界面预览：`npm run ui:preview`（只读，无需语音密钥）。界面与 guide01 角色草案见 [交互设定](docs/ui/guide01-interaction.md)；正式会话沿用本机启动流程，预览图不属于审核视频。

## Model Gateway：多提供商接入（2026-10-18）

`08` §二十九要求业务代码不得直连厂商 SDK。本轮落地声明式 provider 注册表：
**换模型 = 改 `config/model-providers.json` 一行**，代码里只出现 `gateway.generate()`。

- 三方言：`openai`（DeepSeek / 豆包方舟 / vLLM / Ollama / 千问兼容模式）、`dashscope`（千问原生）、`mock`（离线自测）。
- 三条机制约束：**没有隐式默认**（`default: null` 必须显式指定）、**故障转移必须预先声明**（未声明的实例失败就失败，不偷偷换家）、**密钥只从环境变量读**（配置里出现明文会被拒）。
- 鉴权失败（401/403）不跨 provider 兜底 —— 换家只会掩盖配置错误。
- `npm run eval` 产出成功率 / P50 / P95 / P99 / 输出 token / 错误分布 / **内容漂移**（2-gram Jaccard），
  报告带 `configFingerprint` 便于回溯"比的是哪份配置"。

详见 [Model Gateway 说明](docs/model-gateway.md)。Node 回归现为 **192 项**（158 项无回归 + 自然度评分 15 项 + 整场走查 19 项）。
本轮**未接真实密钥**：所有用例走注入式 transport 与 mock，**没有真实模型延迟与质量数据**。
