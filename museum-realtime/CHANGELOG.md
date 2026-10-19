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
