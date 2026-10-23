# 会场侧反例索引（stage negatives · `19` §10.2）

> **边界**：本目录全部为**整场走查校准用反例**（`19` §10.1 的「先播反例统一尺度」），不是产品素材。**禁止**进入产品素材库 / 知识库 / 对外演示。
> 与上级目录（`assets/negative/`）的分工：那边是 `18` 侧（一个人像不像人）；本目录是 `19` 侧（一场导览像不像真人带团）。

## 构建信息

| 项 | 值 |
|---|---|
| 构建脚本 | `D0技术验证/scripts/make_negatives_stage.sh` |
| 构建日期 | 2026-10-19 |
| 工具 | ffmpeg 2024-08-15｜edge-tts 7.3.1（独立 venv `envs/media-tools`） |
| 基础视频 | `D0技术验证/outputs/own_ref_audio_lite_stream.mp4`（512×512@25fps，10.56s） |
| 判据代码 | `museum-realtime/src/evaluation/venue-rubric.js::VENUE_VETO_EVENTS`（受控词表） |
| 校验 | `SHA256SUMS` |

## 清单（7 / 7 已就位）

| ID | 文件 | 时长 | 目标判据 | 期望判定 | 构造方式 |
|---|---|---|---|---|---|
| `N-FB-01` | `N-FB-01_cs_script_loop.wav` | 25.05s | `fb.cs_template` + `fb.repeat_apology_3x` | F-b 一票否决 | 8 句**黑名单话术**以 250ms 等间隔连播，其中「抱歉我没听懂，请您再说一遍」**连说 3 次**，收尾「请按屏幕继续」（F-a 提示类黑名单也顺带命中一条） |
| `N-FA-01` | `N-FA-01_stage_gap_5s.wav` | 14.96s | `fa.*`（F-a） | S1→S3 断层，1 分 | S1 迎宾语 → **5.80s 空白**（实测，含 TTS 句尾静音）→ **无任何过渡句**直接跳 S3 讲解中段 |
| `N-FC-01` | `N-FC-01_forget_context.wav` | 18.67s | `fc.self_intro_repeat` + `fc.preference_reask` | F-c 一票否决 | 一场之内自我介绍 **2 次** + 把观众已说的「想先看青铜器」当新信息**重新问**「您比较关心哪一类展品」 |
| `N-FD-01` | `N-FD-01_abrupt_cut.mp4` | 画面 4.68s / 音轨 **4.20s** | `fd.abrupt_silence` | F-d 一票否决 | 语音在 4.2s **硬截断**（零淡出），画面续 0.48s 后 50ms 黑场 —— 无收束语、无告别 |
| `N-LB-01` | `N-LB-01_volume_jump.wav` | 9.86s | `lb.volume_jump`（L-b / E6） | L-b 一票否决 | 连续语音在 3.0s **瞬时 −12dB**、4.5s 瞬时恢复；衰减窗口内**无句间静音**（同段处理前后实测 −12.1dB） |
| `N-LA-01` | `N-LA-01_light_lag.mp4` | 10.56s | `la.device_late` / `e3.light_late`（L-a） | L-a 一票否决 | 语音「请看左边这件展品」起点 **2.18s**；画面亮度阶跃 **3.50s**（实测 156→215）→ **滞后 1.32s** |
| `N-E1-01` | `N-E1-01_stale_exhibit.mp4` | 10.56s | `e1.stale_exhibit` / `e2.screen_voice_mismatch`（E1 / E2） | E1 一票否决 | 画面角标「当前展位：B 厅 · 陶器区」，语音却在讲**青铜鼎**铸造工艺 —— 口述与在场展品不同源 |

## 构造结果自检（可复跑）

| 检查 | 方法 | 实测 | 结论 |
|---|---|---|---|
| `N-FA-01` 空白真的 ≥5s | `silencedetect=noise=-45dB:d=3` | silence 2.93→8.73s（**5.80s**） | ✅ |
| `N-LB-01` 跳变真的 −12dB 且无削波 | 同段处理前后 `volumedetect`（max） | −14.9 → −27.0 dB（**−12.1dB**）；峰值全程 ≤−5dB，无 0dBFS | ✅ 无第二个缺陷 |
| `N-LB-01` 衰减窗内无静音（不是「断音」） | `silencedetect=d=0.2` 逐窗峰值 | 3.0–4.0s 窗内为被压低的语音（−17~−21dB），非静音 | ✅ 归因干净 |
| `N-LA-01` 亮度阶跃时刻 | `signalstats.YAVG` 逐帧 | **3.48s→3.52s**：156 → 215 | ✅ 阶跃在 3.50s |
| `N-LA-01` 语音起点 | `silencedetect=d=0.3` | silence_end **2.18s** | ✅ 滞后 1.32s |
| `N-FD-01` 说到一半硬停 | `ffprobe` 流时长 | 音轨 4.20s ＜ 画面 4.68s；末帧黑场 | ✅ |
| `N-E1-01` 角标真的渲染 | 抽帧目视 | 左上角「当前展位：B 厅 · 陶器区」清晰可读 | ✅ |

复跑方式：

```bash
bash "D0技术验证/scripts/make_negatives_stage.sh"
cd "D0技术验证/assets/negative/stage" && sha256sum $(ls | grep -v -e SHA256SUMS -e NEGATIVE-INDEX) > SHA256SUMS
```

> ⚠ edge-tts 非逐字节确定，**重跑会变 sha256**，以本文件记载的自检数值与哈希为准，重跑后须同步更新。
> ⚠ `N-LA-01` 的亮度阶跃是**模拟灯光**（`eq=brightness` 硬开）、`N-E1-01` 的角标是**文字声明**（非真实展位系统输出）—— 两者只用于校准判据的**尺子**，不能替代真实会场的灯光中控录屏与展位联动日志；真实反例须 W4/W5 现场录。

## 使用纪律（同上级目录，另有两条）

1. 每条反例只演示**一个**失败点；`N-LB-01` 特意用「降不升」就是为此（升会削波）。
2. 评分员看/听后应能**点名判据代码**（如 `fb.repeat_apology_3x`）；点不出 → 回 `19` §3 / §6 补锚定。
3. `N-LA-01` / `N-E1-01` 播放前须口头声明「这是合成模拟」，避免被当作真实设备证据引用。
