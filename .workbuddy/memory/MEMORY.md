# 项目长期记忆（精简版 · 2026-10-23）

> 全文归档：`memory/archive/MEMORY-2026-10-15-全文归档.md`。只留路线、红线、门槛与指针。

## 一、当前路线（裁决 32/34/37/38/39 + rev.24 讲解优先 + rev.25 试点馆落地）

★ **10-23 试点馆落地（rev.25，Win 侧）**：**试点馆 = 丁文江纪念馆（名人故居，黄桥丁家花园）**｜内容包 = `导览讲解基线/content/dwj/content-pack.json`（六部分/10 时间线/7 语录/6 故事/12 互动展项，事实全挂来源；源 = 3 月方案 PDF，6 月布展大纲被 OneDrive 占位卡住待用户重发）｜独立验证管线 `generate_dwj.py`（事实清单 → DeepSeek → 程序回查）：M1 零编造 / M2 拒答 3/3 / M3 6.5 条每 60s / 全量 1.1 万 token。报告 = `29` 号。展陈方案第五部分已列「时空对话 AI 数字人」展项——本项目是展陈既定展项。DEEPSEEK_API_KEY 落 `museum-realtime/.env.local`（gitignored）。

★ **10-22 用户裁决：讲解内容优先，表现层后置** —— 先做到「问 20 题答对有用 ≥18、不知道就说不知道、一场能带完」。判据 = `28` **M1–M7**（准确率 ≥95%／拒答 100%／密度 ≥6 条·60s／一场 15min／场内问答 100%／首字 ≤1.5s）。`18`/`19` 门槛零变更，仅降优先级。原则 = **生成层插在证据层之后**，不推翻防幻觉纪律。

数字人 = **2D 实时视频 + AIGC 形象**，**不依赖 GPU 硬件**（不依赖 4090 类卡）。
- 四档：**DP-A** x86+NVIDIA（4070 8G 起，1 路）｜**DP-B** Apple Silicon（达标 = **M4 Pro/Max+**，M1–M3 仅预生成）｜**DP-C** 瘦终端+边缘（**主力**）｜**DP-D** 纯云（**不得唯一**）。「路径乙=4090 一机两用」作废。
- **红线**：降档不降标准（裁决 32/34），每档填 `experience_delta`。
- **唯一评价轴 = 交互自然度**（37）：技术栈不参与评分，禁以技术名词代替证据，不禁 3D/UE。
- 合格单位 = **一场**（38）：**12 态管轮内 ≠ 五阶段管场内**，禁以「12 态跑通」代替全流程验收。

## 二、门槛

- 五维 V1 表情／V2 嘴形／V3 头部／V4 躯干／V5 手部 各 ≥4.0，**任一 <3.5 → NO-GO**
- 时序一票否决：T-a 口型 ≤80ms｜T-b 起手｜**T-c 停口（打断 ≤300ms 声画同停）**｜T-d 切换 200–300ms｜T-e 拼接
- 听觉 A1–A4 ≥4.2（先盲听）｜五阶段 S1–S5 各 ≥4.0｜TTFMA P50 ≤1.2s／P95 ≤2.0s｜T4 ≤300ms
- **硬件门槛只采信本项目实测**（39-a）：不引厂商数字，未实测标「待验证外推」

## 三、文档与契约

- `01` V3.2（R1–R11）｜`17` 四档｜`18` 五维｜`19` 五阶段｜`25` 评分工具书｜**`28` 讲解实用化（M1–M7 + P0-1~P1-2）**｜**`29` 丁文江馆内容接入验证**｜`20` 迁移｜`21` Win 验收｜`22` D0-A 执行包｜`23` D0-A 出片｜`26` 并发｜`27` T4
- `10 总表` = **唯一任务口径**（rev.**25**，5 周基线）。#21/#25/#27/#28/#30 已收口；#26 并发：8G 档显存成立（单路 5.28GB）、锁频无吞吐收益 → 多终端走 DP-C；#27 **T4 FAIL**（P95 2190ms，整 chunk 生成）；#34 差 Mac 传回 `d0b_aigc_full.mp4`
- `11`–`16` = W1–W5 派发包｜`12` Golden Set `gc-v1.0`（122 组/420 轮，禁入知识库）
- 契约真相源 = `museum-realtime/contracts/`（**A 区 8 份**）；`museum-ai-guide/contracts/`（34+legacy 3）域内自留（裁决 36）
- 档位契约：`config/deployment-profiles/` + `src/runtime/deployment-profile.js`（反静默回退），`experience_delta` 16 轴全覆盖，`npm run profile`
- 评分已代码化：`rubric.js`/`venue-rubric.js` + `npm run score`/`score:venue`（场级 = 均值 + P10≥3.5）。反例 **14/16 就位**（`D0技术验证/assets/negative/` 18 侧 7 + `negative/stage/` 19 侧 7/7）

## 四、D0 现状

- **D0-B（M1 Max/MLX）不通过**：序列级 **7.9–11.5 fps**（≥25 门槛/≥20 底线）；画质**嘴部结构丢失**。`D0-B环境搭建记录…V1.0.md` = DP-B 门槛唯一来源。
- **D0-A 已跑通（10-18）**：512×512@25fps 出片、画质清晰 → **初步判读 = MLX 移植损失**（待 Mac 同帧位定稿）。`23` 号报告。缺 flash-attn/gcc → SDPA fallback（9.6FPS 仅链路验证）。
- ★ **3080Ti 结论标「上界验证」，不背书 4070 8G 档**；8G 走显存约束复测。
- 对照素材 = `D0技术验证/assets/`（露齿最难档）；**两机对照前必须 sha256 对齐**。
- Win 网络：WSL autoProxy 把 pip 限到 316KB/s（直连 12.5MB/s）→ 大文件 curl 直连；git clone 被墙但 codeload 可达。已固化进 `d0a_bootstrap.sh`。

## 五、双机分工与仓库

- **Win（3080Ti 16G）= D0-A + 全部 Node/Python + 试点馆内容线**；**Mac 只留 Apple 专属**（D0-B MLX/MuseumGuideUE）+ 并行推进 28 号 P0 线。
- 仓库 `github.com/zeemen/Ai.Museum.Guider`（私有，main）。`9b72912` 的 `:` 文件名曾致 Windows 无法 clone（`3c4c182` 已修）；「基线 `0ee7850`」已过期。
- 纪律：收工 push / 开工 pull；禁两机同时有未推送改动过夜；测延迟必须**插电+最佳性能**；git 三配置 `quotepath=false`/`longpaths=true`/`autocrlf=false`

## 六、LLM（10-22 定，10-23 实测验证）

- **供应商 = DeepSeek**：`deepseek-chat`（默认，低成本低延迟）／`deepseek-reasoner`（更强更慢）；密钥只读 `DEEPSEEK_API_KEY`（Win 侧已落 `museum-realtime/.env.local`）。
- 链路：B 区 `museum_agent.llm_gateway` → A 区 `npm run gateway:serve`（127.0.0.1:8099）→ 注册表/方言/failover。**B 区代码零厂商名**，只认 `GUIDE_LLM_INSTANCE`。
- 桥纪律：非回环绑定无 `MODEL_GATEWAY_TOKEN` 则拒启动；错误码原样透传（`credential_missing` 不折叠成 500）；不记录 prompt 内容。
- `28` P0-2 `NarrativeComposer` 已落（证据白名单 + 句级回查 + 整稿拒收/删句两档）；10-23 Mac 侧已跑 **DeepSeek 真实模型 9 段实测（三轮）+ 误杀修复 + 长度退回重试**（`b9397a2`）；Win 侧独立验证管线 `generate_dwj.py` 同日跑通真实生成。
- 实测口径：程序回查挡**编造**，语义**外推**（如「地质学出身」「科学派」）只能靠复评挡——双保险设计。

## 七、其他

- UE/MetaHuman/GuideDriver = 历史资产（协议留作 Avatar Adapter 契约）。
- 合规：AI 内容须**显式+隐式标识**（2025-09-01 办法 + GB 45438-2025）。
- 许可：SoulX 代码 Apache-2.0 ✅／权重待确认 🔴；Qwen Image 走百炼 API；Wav2Lip 系禁用。
- 坑：`node --test` 传 glob；`.git.inactive` 勿改回；`guide-agent` 走 `test:conformance`（PORT 8080），网关 id/seq 水位跨连接持久 → 每轮唯一 id + 递增 seq；B 区 pytest 需 `TMPDIR=工程内 .tmp/pytest`；OneDrive 占位文件读出全零块不报错（判落地要看文件头字节）；`git pull --rebase` 跨机常在 MEMORY.md 冲突，手工合并两边增补。
