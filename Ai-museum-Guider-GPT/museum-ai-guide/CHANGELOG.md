# Changelog

## Unreleased — 观众问答 QAGenerator（`28` P0-3 第一批）
- 新增 `museum_agent.qa`：**机械守卫 → LLM 作答 → 句级回查** 三段式。估价/鉴定类问题不进模型（模板直出）；grounded 回查复用 narrative 证据白名单与数字核对，删句后不足则降级 `unknown_field` 补固定话术。
- 三级不知道与基线 qa-zh.md v1 / `29` 号丁文江验证同口径：`unknown_field` / `no_appraisal` / `no_authentication`（真伪类只给 facts 可核对依据）。
- 新增 `museum_agent.qa_acceptance`：固定 12 问（8 可答 + 4 应拒答）→ M2 拒答率 + M1 代理，退出码如实。
- 实测（deepseek-chat）：**M2 拒答 4/4 = 100%；M1 代理 8/8 grounded、0 删句**；语义层「口长说成口沿到足底」记录为 P1-2 复核项，不凭代理宣布 M1 达标。
- 运行时提示词副本 `config/prompts/qa-zh.md` 与基线逐字节一致（测试防漂移）；qa 测试 11 项，B 区全套 402 通过。

## Unreleased — 数字解析器修复 + P0-2 验收入口（`28` P0-2 第三批）
- **修复数字解析器 bug**：「832.84 千克」的「千」曾被 `_CN_RUN` 当数词解析成 1000，把含「千克」的正确句子整句误删（并导致上一批「内容包缺 mouth_width_cm」的误判——该字段一直在）。修复：中文数字串必须含数位字符，纯位词不当数词。
- 重试上限 1 → 2（共 3 次尝试，反馈带轮次与确切缺口）。
- 新增验收入口 `museum_agent.narrative_acceptance`：一条命令跑完 3 件 × 3 受众、逐段落盘、汇总 M3/M4/长度/tokens；全部通过才 PASS（退出码 0），否则 FAIL（退出码 1），**不改写指标**。
- 正式验收（deepseek-chat）：M3 9/9、M4 9/9；长度 4/9 → 结论 FAIL 如实上报；「千克」修复后 0 处删句误杀。
- narrative 测试 37 → 40 项（B 区全套 369 通过）。

## Unreleased — NarrativeComposer 真实模型实测与修复（`28` P0-2 第二批）
- 真实 DeepSeek-Chat 跑完 3 件 × 3 受众 = 9 段（三轮迭代）：**M3（≥6 条/60s）与 M4 代理 9/9 达标**；长度经「退回重试一次」从 0/9 抬到 5/9，**不宣称全部达标**（DeepSeek-Chat 篇幅随机性，候选对策已记录在 `28`）。
- 修复两处 `mentions_unknown` 误杀：探针片段若逐字出现在 facts 等可用证据则排除；探针最小长度 3 → 4 字（「这件洗」类通用指称不再命中）。
- 提示词升 **v2**（基线与运行时副本同步）：字数按不含标点汉字计、写不足会被退回；类比/换算只许复用 facts 已有数字。
- `NarrativeComposer` 新增长度退回重试一次（反馈含实测字数与确切缺口），`attempts` 写入产出文档。
- fail-closed 实战验证：汝窑段模型编造「约 1086–1106 年」被数字回查当场删句；后母戊鼎内容包缺 `mouth_width_cm` 浮现为内容缺口。**〔订正〕**该字段一直存在，真凶是「千克→1000」解析 bug（见第三批）。
- `deepseek-reasoner` 生成路径返回体 JSON 解析失败（`narrative_invalid_json`），适配列为遗留项。
- narrative 测试 33 → 37 项（B 区全套 366 通过）。

## Unreleased — 讲解生成 NarrativeComposer（`28` P0-2）
- 新增 `museum_agent.narrative`：证据包 → 提示词 → LLM → **逐句回查** → 讲解稿 + `claims[]` + 指标 + CLI。
- 回查分两档处置：引用白名单外字段 / 引用 `unknowns` / 声称写过但稿里没有 → **整稿拒收**；无出处句、数字对不上、命中禁用语 → **删该句**；删超 40% 或留存不足 3 句 → 整稿拒收，不交半成品。
- 新增 `museum_agent.llm_gateway`：经 A 区 Model Gateway 的 HTTP 客户端，**不出现任何厂商名**，只认实例名（默认 `deepseek-chat`，来自 `10` 总表 §7 #21 / 用户 2026-10-22 决策）；上游错误码原样映射，`credential_missing` 不会被折叠成「网关崩了」。
- 提示词固化为 `config/prompts/narrative-zh.md`（与 `导览讲解基线/prompts/narrative-zh.md` 逐字节一致，测试防漂移）；字数口径按 TTS 实测改为 4.8 字/秒。
- 新增 33 项离线测试（Stub LLM + `httpx.MockTransport`）；未接真实密钥，`28` 的 3 件 × 3 受众出稿与 M3/M4 验收**尚未执行**。

## Unreleased — 内容包与 12 维度（`28` P0-1）
- `exhibit.schema.json` 新增可选 `facts` / `context` / `unknowns` / `qa_seeds`：事实可带数值且键名受限，空字段不落库。
- 新增 `museum_knowledge.content_package`：内容包 → 标准 `bundle` 的确定性转换，含 12 维度覆盖率报告与 CLI。
- 缺字段、未知字段、重复 id、缺失来源一律 fail-closed；未给馆藏号时用 `internal.<entity_id>` 占位并显式回报。
- 真实内容包（3 件馆藏）导入与别名解析、幂等重跑已用测试守护；覆盖率暴露 `同类关系/学术争议/综合概述` 三类内容缺口。
- 证据层谓词仍为 5 个（`knowledge_assertion` 约束未改），扩 12 维需 v0003 迁移与逐句 quote，排在文档摄取之后。
- 新增 13 项测试（B 区全量 580 通过 / 4 项外部存储跳过）；未接入真实馆方资料，未宣布全维度入库达标。

## Unreleased — isolated storage acceptance follow-up
- Added disposable native PostgreSQL/Redis orchestration with loopback binding, random credentials and owned-process cleanup.
- Added real PostgreSQL evidence/catalogue backup/restore, post-restore revocation and original/nonempty restore-target rejection exercises.
- Added concurrent PostgreSQL catalogue CAS verification and strict regression with all external storage tests enabled.
- Recorded runtime source provenance separately from Linux/container and real museum acceptance.

## Unreleased — AC-111～AC-120
- Added SHA-pinned GitHub Actions gates and manual source-candidate packaging with no automatic production deployment.
- Added Linux loopback host-network Compose, isolated service env templates, runtime image recipe and dependency snapshot.
- Added bounded ZIP packages, external and per-file hashes, exclusive installs and verified atomic source-pointer rollback.
- Added process-liveness health routes, constrained probes, opt-in bounded watchdog and explicit-duration soak reports.
- Added consistent SQLite backup/new-file restore and guarded PostgreSQL dump/empty-target restore wrappers.
- Added temporary local release exercise and an uncompleted pilot acceptance checklist; real deployment, image build, PostgreSQL restore and 72h soak remain pending.

## Unreleased — AC-101～AC-110
- Added loopback operator console with viewer/editor/curator roles and scoped device credentials.
- Added structured knowledge editing, draft-only submission, PDF/DOCX gateway upload, binding and independent review.
- Added bounded expiring question metadata logs, gap queues and explicit consent gates for optional question text.
- Added UX cohort import, metrics and non-executing session replay, heartbeat freshness and validated release manifests.
- Added a complete local/CI regression command with isolated HTTP integrations, step logs, JUnit and strict integration mode.
- Production SSO/audit, database-level concurrent editing CAS and physical device validation remain pending.

## Unreleased — AC-091～AC-100
- Added strict, bounded UX event journals, atomic batches, stage profiling and slow observation analysis.
- Added explicit correction/cut-review denominators and closed-session conversation depth metrics.
- Added observed-playback gesture frequency review and opt-in proactive cooldown reservations.
- Added deterministic, non-executing interaction replay and escaped local HTML/JSON dashboards.
- Added optional Agent API successful-response timing; retries deduplicate and capacity failures preserve responses.
- Synthetic evaluation fixtures remain separate from real visitor UX and audible latency acceptance.

## Unreleased — AC-081～AC-090
- Added scoped POI resolution, approved-edge routes and versioned SQL catalogue publication with CAS.
- Added facility/media persistence, explicit V1 migration, timezone-aware license checks and asset SHA256 validation.
- Added request-bound HTTP display adapter/receiver with session verification, strict acknowledgements and retry protection.
- Added grounded CompareExhibits, directory-based RecommendNext and complete landmark navigation speech.
- Added actual loopback HTTP integration and reproducible synthetic smoke report; physical display acceptance remains pending.

## Unreleased — AC-071～AC-080
- Added Interaction Director, gesture scheduling/cooldowns, gaze protocol and status-based emotion mapping.
- Added speech settings, bounded pause markup, approved IPA dictionaries and paginated subtitles.
- Added screen-binding consistency checks with receipt-preserving direction fallbacks.
- Added an authenticated response envelope with a separate interaction plan; frozen Response Plan remains compatible.
- Added expected-response playback guards, cancellation cleanup and 18 synthetic avatar protocol fixtures.
- UE5 playback, physical direction and real TTS/IPA acceptance remain pending.

## Unreleased — AC-061～AC-070
- Added structured question focus and explanation contracts, verified Answer Plan compilation and fact-only conversational rendering.
- Added whole-fact duration control, bounded response fallbacks, avoid-topic checks and structural relevance scoring/gating.
- Added evidence-backed premise correction and conservative topic correction without canonical context mutation.
- Added optional max_duration_ms request constraints; authority overrides remain forbidden.
- Added synthetic explanation regression fixtures, a reproducible report and Agent integration coverage.
- Causal explanations remain unsupported without reviewed causal evidence; human UX scores remain unmeasured.

## Unreleased — AC-051～AC-060
- Added authenticated terminal-scoped Agent API, Supervisor, rule router and six registered skills.
- Added input-snapshot reference resolution and per-fact evidence verification without database access.
- Added independent facility/media registries, permission/rights gates and deny-by-default device sinks.
- Added explicit realtime interrupt binding and bounded execution receipts to prevent duplicate actions.
- Added frozen Response Plan composition, safe fallbacks and 26 Agent regressions.

## Unreleased — AC-041～AC-050
- Added canonical context/snapshot and terminal registry contracts, immutable snapshots and resolver-owned transitions.
- Added permission-checked Context API with terminal scope and read-only audit credentials.
- Added Redis CAS transactions, separate session/history TTLs, pinned terminal/policy versions and replay.
- Added scoped touch/alias selection, current/previous/comparison references and confidence/expiry guards.
- Added eight-turn history bound to the original input snapshot, idempotent completed-turn writes and stale-revision protection.
- Added isolated HTTP demos and context regressions; measured local Redis-backed queries separately from real museum accuracy.

## Unreleased — AC-031～AC-040
- Added additive v2 migration for scoped chunks, curated assertions and RAGFlow chunk mappings; preserves v1 records and guards extension rollback.
- Added keyword/vector/hybrid retrieval with injected embedding/reranking interfaces and entity/source scope checks.
- Added independently scored five-state Evidence Gate, UNKNOWN fallbacks, conflict blocking and claim verification skeleton.
- Added Answer Plan contract that forbids factual answers for non-CONFIRMED evidence.
- Added curator-only assertion/binding tools; source revisions, review revocation and association removal invalidate evidence.
- Added 200 synthetic golden rule cases and report, explicitly separate from real museum accuracy.

## Unreleased — AC-021～AC-030
- Added versioned knowledge database migrations, foreign-key constraints and guarded empty-database rollback for PostgreSQL/SQLite.
- Added Source, Entity, Exhibit, Term, Knowledge Pack and atomic bundle import contracts and CRUD tools.
- Added schema-validated, permission-checked ToolGateway dispatch and authenticated local knowledge API.
- Added provenance-preserving PDF/DOCX ingestion, normalized alias resolution, ambiguity handling and deterministic hotword generation.
- Added read-only RAGFlow retrieval with configured dataset scope, error handling and UNKNOWN candidate evidence.
- Added 30 synthetic exhibits and 10 demo Knowledge Packs, runnable HTTP demo and knowledge regression tests.

## Unreleased — AC-007～AC-020
- Added a local streaming WebSocket conversation runtime with isolated sessions and validated payloads.
- Added bounded streaming ASR input, pause detection, PCM TTS fixtures, cancellation and playback acknowledgements.
- Added monotonic first-audio/cancellation/stop-ACK latency summaries and AEC integration interfaces.
- Added a UE5 event client and five-state avatar plugin skeleton; Unreal compilation remains pending.
- Added realtime regression tests and documented mock limitations and hardware acceptance gates.
- Corrected async streaming interface annotations and changed Mock TTS bytes from text to PCM16.

## 0.1.0 - Bootstrap
- Created repository skeleton.
- Added frozen event, agent, skill result, response plan, and speech contracts.
- Added development PostgreSQL/Redis compose stack.
- Added contract schema validation tests.

## 2026-10-15 · 契约收敛第一批

- 七份 A 区权威契约建立原文副本与一致性门禁，三份冲突定义收敛。
- 原内部消费者显式迁入 legacy 双轨并登记退出条件。
- 增加 2D 边界校验，拦截嵌套 3D 字段、语音轮次不一致及重复片段。
- 实际 Agent/播放器接入仍待后续批次。

## 2026-10-15 · 可信 Context 与 2D Agent 接入

- 增加 CanonicalAgentBridge：校验服务端快照、终端所有权和客户端 context 断言，仅允许只读技能。
- 增加 A 格式回复与 2D Interaction Plan 投影，隔离旧动作，不伪造 clip 或 ASR confidence。
- 新增默认关闭的 /v2/agent-events，验证信封关联并使用 A 协调器预留的回复 seq。
- 增加权限、上下文伪造、证据撤销、2D 素材边界及真实 loopback HTTP 回归。
- 终端凭据比较改用 UTF-8 bytes，非法非 ASCII 凭据返回 401。
- 验证：533 项测试通过、零跳过；全部质量门禁与真实 PostgreSQL/Redis 隔离恢复通过。

## 2026-10-15 · A 侧 HTTP 消费接入

- A 区新增 HttpAgentAdapter 与序号预留、取消及迟到回复消费门禁。
- Node→Python loopback 验证确认事实/无证据、认证和伪造 context 拒绝；A 区 68 项测试通过。
- 真实 ASR/TTS 与播放器仍待后续接入，未更改七份冻结 schema。

## 2026-10-15 · A 区素材消费门禁

- A 区增加审核素材目录、文件哈希与规范 Avatar 消费适配器，正常结束等待停止确认。
- 91 项 Node 测试及跨区记录型 presenter 联调通过；真实目录保持空，实际视频解码与现场验收待完成。

## 2026-10-15 · A 区浏览器视频宿主

- 新增真实 HTMLVideoElement 首帧确认、按代次取消和资源释放；A 区 98 项测试通过。
- Chrome 桌面/手机尺寸临时 WebM 验证通过；未改变真实素材审核状态或宣称现场验收完成。

## 2026-10-15 · A 区本机浏览器桥接

- 审核视频字节已可通过认证的本机桥接送入真实 Chrome，等待首帧与停止回执。
- 107 项 Node 测试、既有 Python Agent 联调及浏览器取消/撤销/断线验证通过；未改真实素材状态。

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

- 2026-10-21：复核 V3.2 / 五周总表 / 自然度与全流程验收目标，新增产品对齐审查及按 G1–G7 的差距与收敛顺序；纠正试点清单的 UE5 必选表述。当前复跑 A=211通过/1失败，B=529通过/4外部存储跳过，未宣称RC1通过；未改实现或降低验收门槛。

- 2026-10-21：按产品复核顺序恢复可信基线：CLI关闭等待已接受的打断/恢复，避免停播确认与退出交叉；计时从ASR前开始，新增同一浏览器单调时钟的录音停止→输出确认指标及turn相关性，明确非产品Gate。内部host schema新增可选计时字段，七份canonical schema不变。

- 2026-10-21：推进单点位纵切装配：标准Agent进程新增AGENT_ENABLE_CANONICAL=1显式开启A契约路由并补齐context.read；新增可信Resolver会话准备CLI，创建/选择均走权限网关与revision CAS。默认关闭、无设备权限扩张、不导入演示资料；真实腾讯云凭据及正式形象素材仍待提供，未宣布真实验收。

- 2026-10-21：补齐游客端反馈：ASR完成即显示问题，已验证语音计划按segment_id关联浏览器输出时钟确认后才显示字幕；取消、停播及租约失效清理，旧轮次不得覆盖新轮次。增加有界canonical UI进度消息与可选音频segment_id，七份冻结canonical schema未改；真实口型/云账号/完整整场验收仍待完成。

### 2026-10-22 guide01 讲解表达
- 将已审核角色的简短、温和表达接入 Agent 的澄清、纠正、未知/冲突资料和原因说明模板。沿用结构化事实核验、证据门禁和时长限制，不引入自由改写模型。
