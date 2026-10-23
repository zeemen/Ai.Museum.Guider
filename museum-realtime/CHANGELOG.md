# Changelog

## 2026-10-19 · 整场走查评分与会场侧反例（19 号 §10.2 收口）

- 新增 `src/evaluation/venue-rubric.js`：五阶段 S1–S5 分别打分（**缺一即 fail**，不得部分通过）、**F/L/E 15 条判据逐条二元判定**（未逐条判定 = fail，堵「只报总分」）、**32 条否决事件受控词表**、客观项（打断 ≤300ms / 静默失败 =0 / Current Exhibit ≥99% / 硬切=fail）。
- 静默豁免检查（`19` §7.3）：E1–E7 填 `na` 必须有 `experience_delta` 声明，否则判 fail；F/L 与硬件无关，**不允许 `na`**。馆方话术豁免仅限 F-b，须写明依据并确认同一场未重复播放。
- 新增 `scripts/score-venue.mjs` / `npm run score:venue`（退出码 0/1/2/3，同 `npm run score` 口径）。
- 新增 19 项测试（A 区 173 → **192**）：完整性 / 木桶线 / 阶段级否决 / na 声明 / 豁免边界 / 客观项阻断与 warning / 一致性 / 非法输入 / 模板闭环。
- 配套反例素材（仓库外资产）：`D0技术验证/assets/negative/stage/` 7 条（客服腔 / 阶段断层 / 记忆断裂 / 收束突兀 / 音量跳变 / 灯光滞后 / 换区陈旧内容），构造脚本 `D0技术验证/scripts/make_negatives_stage.sh`。

## 2026-10-19 · 自然度评分锚定与场级聚合（18 号 §9 第 1/3/4 项）

- 新增 `src/evaluation/rubric.js`：封闭维度集（V1–V5 + A1–A4）、**29 条一票否决事件受控词表**、场级聚合（**均值 + P10**，`N<10` 时 P10 退化取最小值）、评分员一致性（±1 分内、下限 80%）。
- 新增 `scripts/score-naturalness.mjs` / `npm run score`：`--template` 出空白评分表；给评分文件出 Gate 报告（Markdown / JSON），**退出码 0 pass / 1 fail / 2 review_required / 3 输入非法**，可直接进 CI 与过程门。
- 三条机制约束（与档位契约同一条纪律）：① **否决只能点名**，自由文本无法进入判定；② **评分冲突先拦**（轮跨度 >1 或一致率 <80% → `review_required`），不得「先判通过后补评」；③ **听觉 4.2 只管整体**，A1–A4 各自只守 3.5 木桶线，避免逼评分员凑分。
- 补 `18` 的聚合缺口：轮次分数 → 场级结论的口径写入 `18` §2.4（升 **V1.2**，**门槛数字零变更**）。
- 15 项测试；**173 项全绿（158 项零回归）**。
- 文档：根目录 `25.自然度评分行为锚定与反例样本集 V1.0.md`（逐档行为锚定 / 15 条反例清单与构造法 / 手部特写采集规范 / `experience_delta` 量化口径）；README 快速开始与测试计数同步。

## 2026-10-18 · Model Gateway（多提供商接入 · 10 总表 #21）

- 新增声明式 provider 注册表 `config/model-providers.json` + `config/model-providers.schema.json`（**配置级 schema，不属 A 区冻结契约集，A 区仍为 8 份**）。换模型只改配置，业务代码只认 `gateway.generate()`。
- 新增 `src/gateway/dialects.js`：`openai` / `dashscope` / `mock` 三方言的请求构造与响应归一化。openai 覆盖 DeepSeek / 豆包方舟 / vLLM / Ollama / 千问兼容模式；dashscope 走千问原生（含 embeddings 与 text-rerank）。
- 新增 `src/gateway/registry.js`：10 个稳定错误码；**没有隐式默认**（`default: null` 时必须显式指定）、**远端 provider 缺 `api_key_env` 直接拒收**（禁止明文密钥）、**failover 目标必须存在且不得成环**。
- 新增 `src/gateway/model-gateway.js`：统一 `generate / stream / embed / rerank / vision`；超时可用 `AbortController` 打断；同 provider 重试与**仅在声明过的 `failover` 内**的跨家转移；每次转移发 `failover` 事件。**401/403 不跨 provider 兜底**（换家只会掩盖配置错误）。
- 新增 `src/gateway/eval.js`：成功率 / P50 / P95 / P99 / 输出 token / 错误分布 / **内容漂移（2-gram Jaccard）**，产出 JSON + Markdown，带 `configFingerprint`。
- 新增命令：`npm run providers`（列注册表，只报"密钥变量是否存在"，不打印密钥）、`npm run eval`（无密钥自动退到 `mock-fast` 并在报告里写明"仅 mock，不得作为选型依据"）。
- 补强 `src/contract/validate.js`：支持 `additionalProperties` 的**对象形式**（字典/map 语义）。此前该形式被静默忽略 —— 导致 provider 内部字段（含 `dialect` 枚举）完全没被校验。修复后既有 125 项零回归。
- 33 项新测试；**158 项全绿（125 项零回归）**。
- 文档：`docs/model-gateway.md`；README 目录树 / 快速开始 / 测试计数同步。

## 2026-10-18 · 部署档位契约（DP-A/B/C/D）

- 新增 A 区第 8 份契约 `contracts/deployment-profile.schema.json`：档位封闭枚举、引擎映射、并发上限、网络跳预算、**16 轴体验差异**、许可状态。
- 新增 `config/deployment-profiles/` 五个实例：`DP-A` / `DP-B` / `DP-C` / `DP-C-cpu` / `DP-D`；**实例名 ≠ 档位**（DP-C 的纯 CPU 变体用 `viseme-fallback` 表达 §4.1 降级，不新增第五档）。
- 新增 `src/runtime/deployment-profile.js`：`listProfiles` / `loadProfile` / `assembleAdapters` / `resolveDeployment`，12 个稳定错误码；**缺档位或字段非法一律抛错，禁止静默回退默认档**。
- 机制级约束：`experience_delta` 必须**完整覆盖 16 轴**（18 号 V1–V5 + A1–A4、19 号 E1–E7），非 `full` 必须写 `note` —— 把「不得悄悄降画质 / 悄悄关灯光」落到代码。
- 新增 `npm run profile` / `scripts/show-deployment-profile.mjs`：列档位清单或单档装配，可直接用于报价与现场确认。
- 27 项档位测试（4 档正例 + 13 条反例 + 全档装配 + 反静默回退）；**125 项全绿，既有 98 项零回归**。
- 同步订正 `CONTRACTS.md` / `contracts/README.md` / `README.md` 的契约份数（7 → 8）与过期测试计数（40 → 125）。

## 2026-10-15 · A → B Agent HTTP adapter

- ConversationSkeleton 支持注入 Agent 与可信 Context provider，HTTP 路径不再使用 Demo 展品/访客假设。
- 请求与回复使用完整 A payload；由协调器预留 response seq，统一状态与业务事件 trace。
- 新增固定端点、认证、不跟随重定向、body 上限、超时与取消的 HttpAgentAdapter。
- 校验信封/请求/回复关联及全部语音片段，拒绝旧 3D 字段与未经审核素材。
- 取消及迟到回复不会进入下一轮；修复首音等待中的取消竞态，失败进入可恢复 ERROR。
- 68 项 Node 测试通过；Node→Python loopback 的确认事实/无证据、认证与伪造 context 联调通过。

## 2026-10-15 · 2D 素材审核与播放边界

- 增加内部素材目录契约与空初始目录，按审核/许可/标识/有效期、语义、路径及 SHA-256 授权。
- 新增 ReviewedAvatarAdapter，使用规范 avatar-command，按代次取消、去重、拒绝迟到播放并等待停止确认。
- HTTP adapter 支持动态素材目录；编排层可注入 Avatar，并在正常语音结束后确认停止。
- 91 项测试通过；跨区审核目录 + 记录型 presenter 联调通过，未批准真实成片或宣称解码/现场验收。

## 2026-10-15 · HTML 视频宿主与真实解码验证

- 新增 HtmlVideoPresenter：校验已授权字节哈希，等待实际首帧后确认，停止时释放视频与 Blob URL。
- 以代次隔离取消/旧停止，并在持续播放时监测审核失效及解码错误。
- 98 项自动化测试通过；真实 Chrome 的桌面/手机尺寸解码与交互验证通过，控制台零错误。
- 临时 WebM 测试素材未登记为真实视频；正式跨进程桥接、真实形象和现场验收待完成。

## 2026-10-15 · Node → 浏览器受控宿主桥接

- 新增本机单 renderer 能力认证通道及内部消息契约，复用 A 信封与协调器唯一序号分配器。
- 审核字节跨进程送达真实视频播放器，等待首帧和停止回执；租约失效、断线和迟到 ACK 均失败收口。
- 宿主故障会取消当前轮次并进入 ERROR，旧轮次故障不污染新轮次。
- 107 项测试通过，既有 Python Agent 联调及真实 Chrome 桌面/手机尺寸桥接验证通过。
- 使用临时合成视频，未修改真实素材审核状态；ASR/TTS 与现场验收仍待完成。

## 2026-10-16 — 会话故障恢复与终止

A 区新增等待播放器复位确认的 recover、终止式 close 与资源释放，屏蔽迟到 ASR/Agent 结果；取消监听异常隔离。115 项 Node 测试及跨区 Avatar 集成通过。B 区接口和七份冻结契约不变。

### 2026-10-16 — 浏览器会话生命周期回归

修复 BrowserVideoHost 并发关闭提前返回及关闭后创建播放记录的边界，关闭操作共享 Promise，等待端口释放。117 项 Node 测试通过；Chrome 实测素材撤销→ERROR→恢复监听→新轮播放、播放中关闭→画面移除与端口释放。使用合成测试素材、Mock ASR/TTS；未做实体设备验收。

## 2026-10-17 — 可启动本机导览联调入口

A 区增加 npm run local：启动前审核素材校验、显式 Mock/HTTP Agent 选择、终端文字提问及状态/打断/恢复/退出，关闭释放本机浏览器宿主。HTTP 模式必须传入 Resolver 会话，凭据只读环境变量，默认 context 为空。新增操作文档与回归；Chrome 合成视频联调通过。正式素材和真实语音未接入。

验证：123/123 Node 测试、跨区 Avatar HTTP 集成，以及 Chrome 桌面/移动端 CLI 操作链路均通过。

## 2026-10-17 — 流式 ASR 接入基础

A 区新增 StreamingAsrAdapter 与 asrFactory 注入，支持规范化 partial/final、限额 PCM 流、截止时间、取消及 iterator 清理；ASR 失败不触发 Agent，取消旧 token 后进入 ERROR，允许复位后新轮重试。新增 10 项用例，总计 133 项 Node 测试通过。未进行真实云识别或麦克风验收，B 区协议不变。

## 2026-10-18 — 流式 TTS 与声画共同停止

A 区新增 StreamingTtsAdapter/ttsFactory：限额 PCM 流、背压、实际播放确认后首音、drain、限时停止、取消与失败重试。协调器 TTS 异常进入 ERROR，打断/恢复/关闭等待声画共同确认。新增 14 项测试，总计 147 项 Node 测试全部通过；跨区 Avatar HTTP 集成回归通过。真实合成服务和声卡输出未接入，B 区协议及七份冻结契约不变。

## 2026-10-18 — 豆包 TTS 2.0 供应商接入

A 区新增 seed-tts-2.0 官方 SSE transport：私有语音 API Key、24kHz PCM 增量转换、结束帧校验、限额/超时/取消、安全错误。新增 tts:doubao WAV 试听命令及本机会话 ttsProvider/audioSink 成对注入。新增 11 项测试，总计 158 项通过，跨区集成回归通过。未配置语音 Key，未发起真实云请求；免费试用需在控制台确认，不等同于无限免费。

## 2026-10-18 — 用户自选 TTS 服务与 API

新增本机设置页、私有配置文件、豆包/兼容语音接口选择、用户模型/音色/API地址/Key配置与显式试听。新增兼容PCM供应商适配，新会话可读取配置快照；换服务或endpoint不沿用旧密钥，页面不回显Key，不自动消费额度。168项Node测试、跨区集成及Chrome桌面/移动操作验证通过。真实模型账户调用与终端音频sink未验收。

## 2026-10-18 — 用户TTS配置接通浏览器实际音频输出

新增WebAudio PCM播放端及宿主音频分块/确认/停止/独立租约协议，复用认证、信封和协调器序号。local新增--tts-config，启用声音前不调用模型；传入配置后不静默回退Mock。修复迟到取消回调覆盖已停止状态及预期回执410噪音。176项Node测试、跨区回归、Chrome端到端及独立音频租约验证通过；使用合成PCM和本机模型夹具，真实云调用为0，实体声学未验收。

## 2026-10-18 — 实际麦克风采集与本页检测

新增16kHz AudioWorklet PCM采集、20ms分块、有界队列与生命周期清理；设置页新增授权录音、音量、停止/取消、本地试听/下载。修复权限失败误报取消及旧授权回调影响新录音的边界。新增10项测试，总计186项通过，跨区回归及Chrome虚拟麦克风桌面/移动验证通过。音频不上传，实际ASR、VAD/AEC和语音触发仍待接入。

- 2026-10-18：A 新增用户自选模型的兼容 ASR 后端（录音结束后 multipart WAV 转写），本机会话支持注入 ASR；增加超时、取消、输入/响应限额及 PCM→ASR→Agent→播放集成验证。浏览器 ASR 配置和语音提交尚未接线，未调用真实云端。七份 canonical schema 保持冻结。

- 2026-10-18：设置页新增独立 ASR 地址/模型/密钥及主动发送录音识别，支持取消、限额和密钥私有保存。本机会话可读取 asrConfigPath。193 项测试与 Chrome 桌面/手机合成音频验证通过；导览会话的浏览器语音入口仍待接线，未验证真实云端。

- 2026-10-19：浏览器点击说话→已配置 ASR→Agent→TTS/视频闭环完成；CLI 新增 --asr-config，支持识别阶段取消、下一轮恢复、一次性录音凭据和重复提交拒绝。内部 host schema 扩展 microphone 消息；七份 canonical schema 未改。196 项回归及 Chrome 合成音视频验收通过，真实云端和现场设备待验收。

- 2026-10-19：新增 local:check 离线交付预检，检查审核素材全量哈希/有效期、Agent 模式与私有 ASR/TTS 配置，输出脱敏 JSON 并保留真实验收待办。不启动服务、不调用模型；生产素材目录为空时明确失败。新增 4 项测试；七份 canonical schema 未改。

- 2026-10-19：按产品决定，新 ASR/TTS 配置默认腾讯云语音；新增原生 SentenceRecognition / TextToVoice 与 TC3 后端签名，设置页支持私有 SecretId/SecretKey。保留豆包及兼容服务、旧配置不迁移；补充供应商/账号切换、取消和 Chrome 合成音视频验证。未调用真实腾讯云账号，七份 canonical schema 未改。

- 2026-10-21：按产品复核顺序恢复可信基线：CLI关闭等待已接受的打断/恢复，避免停播确认与退出交叉；计时从ASR前开始，新增同一浏览器单调时钟的录音停止→输出确认指标及turn相关性，明确非产品Gate。内部host schema新增可选计时字段，七份canonical schema不变。

- 2026-10-21：推进单点位纵切装配：标准Agent进程新增AGENT_ENABLE_CANONICAL=1显式开启A契约路由并补齐context.read；新增可信Resolver会话准备CLI，创建/选择均走权限网关与revision CAS。默认关闭、无设备权限扩张、不导入演示资料；真实腾讯云凭据及正式形象素材仍待提供，未宣布真实验收。

- 2026-10-21：补齐游客端反馈：ASR完成即显示问题，已验证语音计划按segment_id关联浏览器输出时钟确认后才显示字幕；取消、停播及租约失效清理，旧轮次不得覆盖新轮次。增加有界canonical UI进度消息与可选音频segment_id，七份冻结canonical schema未改；真实口型/云账号/完整整场验收仍待完成。

### 2026-10-22 游客交互界面与角色草案
- 将宿主页面整理为桌面分栏、手机纵向的游客界面，保留真实语音、字幕、完整回答与取消链路。
- 增加 guide01 静态形象草案、角色介绍、交互规范及只读 `ui:preview`；审核视频与生产前置检查不变。

- 用户审核通过 guide01 角色设定与静态UI肖像；页面更新为“AI 生成形象 · 静态展示”，保留独立动态视频验收。

- 增加游客可见的录音/准备/讲解/取消阶段标识；只有当前轮真实音频输出确认后进入讲解状态。新增旧轮次不能恢复状态的回归测试。

- 游客UI收尾：声音启用前禁止录音；真实输入音量/剩余时长；麦克风权限、缺失、占用提示与重试；游客文案移除内部播放术语。最终224项测试通过，交付范围与阻塞见 docs/ui/delivery-status.md。
