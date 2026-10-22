# 项目长期记忆（精简版 · 2026-10-18）

> 全文归档：`memory/archive/MEMORY-2026-10-15-全文归档.md`。只留路线、红线、门槛与指针。

## 一、当前路线（裁决 34/37/38/39 + **rev.24 优先级校正 10-22**）

★ **2026-10-22 用户裁决：讲解内容优先，数字人表现层后置** —— 先做到「观众问 20 个问题答对有用 ≥18、不知道就说不知道、一场能带完」；数字人形象/表情/口型/动作全部推后。判据 = `28` 号 **M1–M7**（事实准确率 ≥95%、拒答 100%、信息密度 ≥6 条/60s、一场 15min、场内实用问答 100%、首字 ≤1.5s）。`18`/`19` 门槛零变更，仅降优先级。
- 诊断结论：B 区讲解只有 **5 谓词 + 模板渲染 + 零 LLM 调用**，内容层是 demo → 讲青铜鼎只能说「材质：青铜」。改造原则 = **生成层插在证据层之后**（复用 claim 校验做句级回查），不推翻防幻觉纪律。

数字人 = **2D 实时视频 + AIGC 虚拟形象**，**算力不依赖 GPU 硬件**（不依赖 4090 类高端卡）。
- 四档：**DP-A** x86+NVIDIA（4070 8G 起，1 路）｜**DP-B** Apple Silicon（达标 = **M4 Pro/Max+**，M1–M3 仅预生成）｜**DP-C** 瘦终端+边缘服务端（**主力**）｜**DP-D** 纯云（**不得唯一**）。
- 「路径乙 = 4090 一机两用」**作废**；4090 降为可选加速。
- **红线**：体验门槛不因硬件降档而下调（裁决 32/34）—— 降档 ≠ 降标准，每档填 `experience_delta`。
- **唯一评价轴 = 交互自然度**（裁决 37）：技术栈不参与评分；禁以技术名词代替自然度证据；不禁 3D/UE，由需求拉动。
- 合格单位 = **一场**（裁决 38）：12 态管轮内 ≠ 五阶段管场内，禁以「12 态跑通」代替全流程验收。

## 二、文档索引

- `01`（V3.2 总纲 R1–R11）｜`17` 算力四档｜`18` 五维（**V1.2**）｜**`25` 评分工具书**｜`19` 五阶段·七子系统｜`20` 迁移｜`21` Win 验收｜`22` D0-A 执行包
- **自然度评分已代码化（10-19）**：`25` 号 = 逐档行为锚定 + 反例集 + 手部采集规范 + `experience_delta` 量化口径；`museum-realtime/src/evaluation/rubric.js` + `npm run score`（退出码 0/1/2/3）。场级 = **均值 + P10≥3.5**，N<10 取最小值；听觉 4.2 只整体、子项守 3.5。**反例 7/16 就位** = `D0技术验证/assets/negative/`（`NEGATIVE-INDEX.md` + `SHA256SUMS`，脚本 `scripts/make_negatives.sh`，edge-tts 在 `envs/media-tools`）。
- **反例素材 7/16 就位（10-19）**：`D0技术验证/assets/negative/`（18 侧 7 条）；**19 侧 7/7 就位** `negative/stage/`（rev.22）+ 场级评分 `venue-rubric.js` + `npm run score:venue`（五阶段缺一即 fail / 未逐条判=fail / E 项 na 须 delta 声明）。实拍反例待 W4/W5 现场。
- `10.开发路线与周期任务总表 V3.0.md` = **唯一任务口径**（rev.**23**，**5 周基线**；B03 12 周仅延期预案）；**#21/#25/#27/#28/#30 已收口**；**#26 并发矩阵已实测（10-20，`26` 号报告）：8G 档显存维度成立（单路 5.28GB）、锁频下并发无吞吐收益 → 多终端走 DP-C**；**T4 实测 FAIL（10-21，`27` 号报告）：P95 2190ms，整 chunk 生成形态所致（99.5% 在推理）→ 达标走 DP-C 预缓冲/引擎改造/目标硬件复测**；#34 仅差 Mac 传回 d0b_aigc_full.mp4 定稿（**开发环境 = 3080Ti 16G，不再等 4070**）
- `11`–`16` = W1–W5 派发包｜`12` Golden Set `gc-v1.0`（122 组/420 轮，受控，禁入知识库）
- 契约真相源 = `museum-realtime/contracts/`（**A 区 8 份** = W1 冻结 7 份 + `deployment-profile`）；`Ai-museum-Guider-GPT/museum-ai-guide/contracts/`（34+legacy 3）仅域内自留（裁决 36）
- **档位契约已落地（10-18）**：`config/deployment-profiles/`（DP-A/B/C/**C-cpu**/D，**实例名≠档位**）+ `src/runtime/deployment-profile.js`（反静默回退）；`experience_delta` 强制 16 轴全覆盖；`npm run profile` 出清单；`npm test`=**125**。

## 三、验收门槛

- 五维 **V1 表情/V2 嘴形/V3 头部(含视线)/V4 躯干/V5 手部** 各 ≥4.0；**任一 <3.5 → NO-GO**
- 时序一票否决：T-a 口型 ≤80ms｜T-b 起手｜**T-c 停口（打断 ≤300ms 声画同停）**｜T-d 切换 200–300ms｜T-e 拼接
- 听觉 **A1–A4 ≥4.2**（先盲听）｜五阶段 **S1–S5 各 ≥4.0**
- KPI：**TTFMA P50 ≤1.2s / P95 ≤2.0s**；Barge-in ≤300ms；**T4 首帧 ≤300ms**
- **硬件门槛只采信本项目实测**（裁决 39-a）：不引厂商数字；未实测标「待验证外推」

## 四、D0 验证现状

- **D0-B（M1 Max/MLX）不通过**：序列级 **7.9–11.5 fps**（门槛≥25 底线≥20，整段序列级口径）；Day-1 画质**嘴部结构丢失**。记录 = `D0技术验证/D0-B环境搭建记录…V1.0.md`（DP-B 门槛唯一来源）。
- **D0-A 已跑通（10-18 晚）**：torch2.7.1+cu128 cuda=True；两段素材 512×512@25fps **出片、画质清晰**→ **P0 初步判读 = MLX 移植损失**（待 Mac 同帧位定稿）。报告 = `23.D0-A 首日出片报告 V1.0.md`。
- ★ D0-A 缺件 = flash-attn + gcc（皆被墙/无 sudo）→ SDPA fallback，9.6FPS 仅链路验证；引擎有 SDPA 兜底，画质不受影响。
- ★ wsl.exe 黑名单已解除（10-18），Agent 可执行 WSL；剩 5 条 session 类非威胁库。
- ★ **本机网络**：WSL autoProxy 代理把 pip 限到 316KB/s（直连 12.5MB/s）→ 大文件 curl 直连落盘；git clone 被墙但 codeload 可达；GitHub releases 不可达。已固化进 `d0a_bootstrap.sh`。
- ★ **3080Ti 结论标「上界验证」**，**不背书 4070 8G 档**；8G 走显存约束复测（`set_per_process_memory_fraction(8192/16384)`）。
- 对照素材 = `D0技术验证/assets/`（露齿最难档，带耳麦）；**两机对照前必须 sha256 对齐**，哈希已落 `SHA256SUMS`。

## 五、双机分工与仓库

- **Win 笔记本（3080Ti 16G）= D0-A + 全部 Node/Python 开发**；**Mac 只留 Apple 专属**（D0-B MLX/MuseumGuideUE）。
- 仓库 `github.com/zeemen/Ai.Museum.Guider`（私有，main）。★ `9b72912` 的 `:` 文件名曾致 Windows 无法 clone，`3c4c182` 已修；「基线 `0ee7850`」已过期。
- 纪律：收工 push / 开工 pull；禁两机同时有未推送改动过夜。
- 笔记本测延迟必须**插电 + 最佳性能**，否则数据作废。
- git 三配置已配：`quotepath=false`/`longpaths=true`/`autocrlf=false`。

## 六、其他

- UE/MetaHuman/GuideDriver = 历史资产（协议留作 Avatar Adapter 契约）。
- 合规：AI 内容须**显式+隐式标识**（2025-09-01 办法 + GB 45438-2025）。
- 许可：SoulX **代码 Apache-2.0 ✅**/权重待确认 🔴/上游 Wan2.1·LTX-Video 待核 🔴；**Qwen Image 走百炼 API**（开源权重仅非商用）；Wav2Lip 系禁用。
- 坑：`node --test` 传 glob；`.git.inactive` 勿改回；`guide-agent` 走 `test:conformance`（PORT 默认 8080），网关 id/seq 水位跨连接持久 → 每轮唯一 id + 递增 seq。
