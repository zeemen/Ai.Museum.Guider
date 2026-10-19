# 反例样本索引（NEGATIVE-INDEX）

> **边界**：本目录全部为**评分员校准用反例**，不是产品素材。**禁止**进入产品素材库 / 知识库 / 对外演示 / 客户交付（`25` §6.1）。
> **文本**：所有语音内容为校准用中性文案，**不构成任何展品事实**。
> **合成语音 ≠ 产品 TTS**：本批用 edge-tts 合成，仅用于制造「可听辨的缺陷」，不代表 CosyVoice / 未来线上音色的表现。

## 构建信息

| 项 | 值 |
|---|---|
| 构建脚本 | `D0技术验证/scripts/make_negatives.sh` |
| 构建日期 | 2026-10-19 |
| 工具 | ffmpeg 2024-08-15 (gyan full build)｜edge-tts 7.3.1（独立 venv `envs/media-tools`） |
| 基础视频 | `D0技术验证/outputs/own_ref_audio_lite_stream.mp4`（D0-A MuseTalk 出片，512×512@25fps，10.56s） |
| 语音音色 | `zh-CN-XiaoxiaoNeural`（女）/ `zh-CN-YunxiNeural`（男，仅用于音色跳变） |
| 校验 | `SHA256SUMS`（本文件不参与自校验） |

## 清单（7 / 16 已就位）

| ID | 文件 | 时长 | 目标判据（`rubric.js::VETO_EVENTS`） | 期望判定 | 构造方式 | sha256（前 12 位） |
|---|---|---|---|---|---|---|
| `N-A1-01` | `N-A1-01_monotone.wav` | 15.72s | `a1.monotone` | 1 分 / A1 判 0 | 5 句独立合成后以 **120ms 等间隔**硬拼（句句同一升降调、无长句语气连贯） | `94c2fab440db` |
| `N-A2-01` | `N-A2-01_no_breath_20s.wav` | **21.85s** | `a2.no_breath_20s` | 1 分 / A2 判 0 | 单句无标点长文本一次合成，再删除 >80ms 静音段 | `c1ce997226ba` |
| `N-A3-02` | `N-A3-02_repeat_script.wav` | 12.61s | `a3.repeat_script` | 1 分 / A3 判 0 | 同一句、同音色、同参数合成 3 次，400ms 间隔拼接 | `3b830b9f3219` |
| `N-A4-01` | `N-A4-01_splice_click.wav` | 7.39s | `a4.splice_click`（兼 T-e） | 1 分 / A4 判 0 | 半句女声 + 半句男声，**零交叉淡化**硬拼 | `726a020b55d2` |
| `N-A4-02` | `N-A4-02_buzz.wav` | 15.72s | `a4.buzz` | 1 分 / A4 判 0 | 正常语音 + 50Hz 工频 + 白噪 + 8kHz 往返重采样 | `03c5ce2b178f` |
| `N-V2-02` | `N-V2-02_voice_picture_split.mp4` | 画面 10.56s / 音轨 **7.50s** | `v2.voice_picture_split` + `t.stop_not_synced` | V2 / V5 判 0 | 音轨在 7.5s 截断，画面保留全长 | `17dab4343abf` |
| `N-V2-03` | `N-V2-03_phase_300ms.mp4` | 10.92s | `t.lip_phase`（>80ms） | V2 判 0 | 音轨整体 `adelay=300ms`，画面原位 | `d496ef10c664` |

## 构造结果自检（可复跑）

| 检查 | 方法 | 实测 | 结论 |
|---|---|---|---|
| `N-A2-01` 真的「无换气」 | `silencedetect=noise=-40dB:d=0.08` | **0 处** ≥80ms 静音；总长 21.85s | ✅ 满足「≥20s 无换气」 |
| `N-A4-01` 真的是硬拼（无淡入淡出掩盖） | `silencedetect=noise=-45dB:d=0.05` | 拼接点**无静音**、无渐变段 | ✅ 断点裸露 |
| `N-A4-02` 嗡声真的能听出来 | `bandpass f=50 w=8` 后 `volumedetect` | 反例 **-37.0 dB** vs 原始 **-49.0 dB**（+12dB） | ✅ 50Hz 可辨 |
| `N-V2-02` 声停嘴不停 | `ffprobe` 流时长 | 音轨 7.50s ＜ 画面 10.56s | ✅ 停声后画面继续 |
| `N-V2-03` 唇先动 300ms | 前 0.25s `volumedetect` + 0.25–0.55s 对比 | 前段 **-91.0 dB（静音）**，0.25s 后 **-21.6 dB** | ✅ 音轨整体延后 300ms |

复跑方式：

```bash
bash "D0技术验证/scripts/make_negatives.sh"
cd "D0技术验证/assets/negative" && sha256sum $(ls | grep -v SHA256SUMS) > SHA256SUMS
```

> ⚠ edge-tts 走 wss，偶发连接超时；脚本已内置 5 次重试。**重新生成会改变 sha256**（TTS 非逐字节确定），故以本文件的哈希为准，重跑后须同步更新。

## 使用纪律

1. **只在 §8.2 校准会与 §6.1 允许的场景使用**；播完不得留在素材目录的候选区。
2. 每条反例只演示**一个**失败点 —— 不要在同一段里叠加两个缺陷（会污染评分员归因）。
3. 评分员看/听后应能**点名对应代码**；点不出就说明锚定不够，回到 `25` §3–§5 补，而不是改判「感觉不对」。
4. 新增反例必须：写进本索引 + 记 sha256 + 标注目标判据；**未登记 = 未就位**。
