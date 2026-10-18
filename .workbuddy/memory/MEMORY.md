# 项目长期记忆（精简版 · 2026-10-18）

> 全文归档：`memory/archive/MEMORY-2026-10-15-全文归档.md`（41.9K）。本文件只留路线、红线、门槛与指针。

## 一、当前路线（裁决 34/37/38/39）

数字人 = **2D 实时视频 + AIGC 虚拟形象**，**算力不依赖 GPU 硬件**（不依赖 4090 类高端卡）。
- 四档：**DP-A** x86+NVIDIA（4070 8G 起，1 路）｜**DP-B** Apple Silicon（达标 = **M4 Pro/Max+**，M1–M3 仅预生成）｜**DP-C** 瘦终端+边缘服务端（**主力**）｜**DP-D** 纯云（**不得唯一**）。
- 「路径乙 = 4090 一机两用」**作废**；4090 降为可选加速。
- **红线**：体验门槛不因硬件降档而下调（裁决 32/34）—— 降档 ≠ 降标准，每档填 `experience_delta`。
- **唯一评价轴 = 交互自然度**（裁决 37）：技术栈不参与评分；禁以技术名词代替自然度证据；不禁 3D/UE，由需求拉动。
- 合格单位 = **一场**（裁决 38）：12 态管轮内 ≠ 五阶段管场内，禁以「12 态跑通」代替全流程验收。

## 二、文档索引

- `01`（V3.2 总纲 R1–R11）｜`17` 算力四档｜`18` 五维｜`19` 五阶段·七子系统｜`20` 迁移｜`21` Win 验收｜`22` D0-A 执行包
- `10.开发路线与周期任务总表 V3.0.md` = **唯一任务口径**（rev.16，**5 周基线**；B03 12 周仅延期预案）
- `11`–`16` = W1–W5 派发包｜`12` Golden Set `gc-v1.0`（122 组/420 轮，受控，禁入知识库）
- 契约真相源 = `museum-realtime/contracts/`（**A 区 8 份** = W1 冻结 7 份 + `deployment-profile`）；`Ai-museum-Guider-GPT/museum-ai-guide/contracts/`（34+legacy 3）仅域内自留（裁决 36）
- **档位契约已落地（10-18）**：`config/deployment-profiles/`（DP-A/B/C/**C-cpu**/D，**实例名≠档位**）+ `src/runtime/deployment-profile.js`（反静默回退）；**`experience_delta` 强制 16 轴全覆盖**，非 full 必写 note。`npm run profile` 出档位清单。`npm test`=**125**。

## 三、验收门槛

- 五维 **V1 表情/V2 嘴形/V3 头部(含视线)/V4 躯干/V5 手部** 各 ≥4.0；**任一 <3.5 → NO-GO**
- 时序一票否决：**T-a 口型相位 ≤80ms**｜T-b 起手时机｜**T-c 停口收势（打断 ≤300ms 声画同停）**｜T-d 切换 200–300ms｜T-e 分段拼接
- 听觉 **A1–A4 ≥4.2**（先单独盲听不配画面）｜五阶段 **S1–S5 各 ≥4.0**
- KPI：**TTFMA P50 ≤1.2s / P95 ≤2.0s**；Barge-in ≤300ms；**T4 首帧 ≤300ms**
- **硬件门槛只采信本项目实测**（裁决 39-a）：不引厂商数字；未实测标「待验证外推」

## 四、D0 验证现状

- **D0-B（M1 Max/MLX）不通过**：序列级 **7.9–11.5 fps**（门槛 ≥25、底线 ≥20，须**整段序列级**口径）；Day-1 画质**嘴部结构丢失**。记录 = `D0技术验证/D0-B环境搭建记录…V1.0.md`（DP-B 门槛唯一来源）。
- **D0-A（WSL2+CUDA/3080Ti）已跑通（10-18 晚）**：torch2.7.1+cu128 cuda=True；官方示例 66.2s + 自有素材 10.58s 均 512×512@25fps **出片、画质清晰**（露齿/发丝/耳麦可辨）→ **P0 初步判读 = MLX 移植损失**（待 Mac 同帧位定稿）。报告 = `23.D0-A 首日出片报告 V1.0.md`。
- ★ D0-A 缺件：flash-attn（GitHub 资产被墙）+ torch.compile（无 gcc）→ 走 SDPA fallback，帧率 9.6FPS **仅链路验证非档位结论**；补件后重测。引擎 `flash_attention()` 有 SDPA 兜底，画质不受影响。
- ★ **wsl.exe 黑名单已解除（10-18 20:26）**，Agent 可直接执行 WSL。名单剩 5 条 session 类（reg/sc/schtasks/wmic/wslconfig），非威胁库。
- ★ **本机网络（跨会话必读）**：WSL autoProxy 注入 127.0.0.1:10808 会把 pip 限到 316KB/s → 大文件一律 curl 直连落盘；可用源 = 阿里云 pytorch-wheels 12.5MB/s、清华 PyPI 25MB/s；git clone 被墙但 **codeload 可达**（tarball）；GitHub releases 资产不可达。已固化进 `d0a_bootstrap.sh`。
- ★ **3080Ti 结论标「上界验证」**，**不背书 4070 8G 档**；8G 走显存约束复测（`set_per_process_memory_fraction(8192/16384)`）。
- 对照素材 = `D0技术验证/assets/`（露齿最难档，带耳麦）；**两机对照前必须 sha256 对齐**，哈希已落 `SHA256SUMS`。

## 五、双机分工与仓库

- **Win 笔记本（3080Ti 16G）= D0-A + 全部 Node/Python 开发**；**Mac 只留 Apple 专属**（D0-B MLX/MuseumGuideUE）。
- 仓库 `github.com/zeemen/Ai.Museum.Guider`（**私有**，main）。★ `9b72912` 含 `:` 文件名使 **Windows 无法 clone**，`3c4c182` 已改名修复；文档「基线 `0ee7850`」已过期。
- 纪律：收工 push / 开工 pull；**禁两机同时有未推送改动过夜**；按主题提交。
- 笔记本测延迟必须**插电 + 最佳性能**，否则数据作废。
- git 三配置已配：`quotepath=false`/`longpaths=true`/`autocrlf=false`。

## 六、其他

- UE/MetaHuman/GuideDriver = **历史资产**（UE 降为需求拉动的旗舰 SKU，不再调优；协议留作 Avatar Adapter 契约）。
- 合规：AI 生成内容须**显式+隐式标识**（《标识办法》2025-09-01 + GB 45438-2025）。
- 许可：SoulX **代码 Apache-2.0 ✅**/权重待确认 🔴/上游 Wan2.1·LTX-Video 待核 🔴；**Qwen Image 走百炼 API**（开源权重仅非商用）；Wav2Lip 系禁用。
- 坑：`node --test` 必须传 glob；`museum-ai-guide/.git.inactive` **勿改回 `.git`**；`guide-agent` 走 `npm run test:conformance`（跟随 PORT，默认 8080），网关 **id 去重与 seq 水位跨连接持久** → 测试须每轮唯一 id + 递增 seq，否则二次运行假失败。
