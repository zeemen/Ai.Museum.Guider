# D0 执行作业指导书（Windows + WSL2 · 工程师版）

| 项 | 内容 |
|---|---|
| 版本 | V1.0 · 2026-10-14 ／ **V1.1 · 2026-10-15（适配 D0-A「8G+ 显存」档）** |
| **执行人** | 工程师（在工作站上独立执行，**不需回报中间过程**） |
| **环境** | **Windows + WSL2**（已确认）；**NVIDIA 8G+ 显存（RTX 4070 或以上）**；商用 AIGC API Key 已在手 |
| 上位依据 | `D0技术验证/D0-验证执行计划.md`（**V1.3**）+ **`17.算力架构与设备适配方案`（四档部署）** —— **判定标准一字不改** |
| 配套 | `D0技术验证/D0-启动包（执行清单·记录模板·许可尽调初步）V1.0.md`（记录模板与判定汇总表） |
| 工具 | `D0技术验证/tools/t4_timer.py`（T4 打点器，零依赖，已自检通过） |

> **➡️ 本文覆盖哪一档（V1.1 新增）**
> 本文是 **D0-A 档**（x86 + NVIDIA + Windows/WSL2）的作业指导书，适用 **RTX 4070 8G 及以上**任意显存档位。
> - **D0-B 档（Apple Silicon Mac）**：**不适用本文** —— 走 **Python 3.12 + MLX + `mlx-community/MuseTalk-1.5-fp16`**，**无需 CUDA、无需 NVIDIA 驱动链**，见 `17` §3「DP-B」。
>   ⚠️ **2026-10-15 晚实测（裁决 39）**：D0-B 已在 **M1 Max** 上跑完并判 ❌（12.27 fps + 画质未过）→ **M1–M3 仅可预生成**，
>   **达标机需 M4 Pro / Max 及以后**；完整记录见 `D0-B环境搭建记录（Apple Silicon·MLX）V1.0.md`（内部 V1.4）。
> - **D0-C 档（瘦客户端）**：用本文跑起的 D0-A 服务端，终端用**普通 PAD 浏览器**验证即可。
> - **⚠️ 显存差异**：本文示例偶以 4090 举例（显存 24564MiB）；若实际是 **4070（8188MiB）**，属**预期档位**，按 §6 的显存压力处置（降分辨率 / 减路数），**不代表失败**。

> **这份文档怎么用**：从头到尾照着做。每一步都给了**命令**、**预期输出**和**自检点**。
> 遇到「★ 自检点」必须确认通过再往下走 —— 后面每一步都依赖前一步。
> 全部做完后，把 §7 的产物交回即可。

---

## 0. 先明确三件事（避免做错方向）

**① 这是「一票否决制」的验证，不是「跑起来就算过」。**
通过标准是 **T4 ≤300ms** 且 **形象一致性达标** 且 **主观观感可过关**。「官方示例跑通了」**不算 D0 通过** —— 必须用**我们自己生成的定妆照**复测。

**② WSL2 有一条铁律：所有工作必须在 WSL 的 Linux 文件系统内。**
即 `~/d0/`（或任何非 `/mnt/` 路径）。**绝对不要放在 `/mnt/c/...` 或 `/mnt/d/...` 下。**
原因：WSL2 跨文件系统（drvfs/9p）的 I/O 慢 5–10 倍，会导致权重加载、视频写出慢到无法接受，且极易误判为「引擎性能差」。**这条搞错，整个 D0 的延迟数据都是废的。**

**③ 驱动只在 Windows 装，WSL 里不要再装显卡驱动。**
WSL2 的 GPU 直通由 Windows 侧的 NVIDIA 驱动提供；在 WSL 内装驱动会破坏直通。

---

## 1. Windows 侧准备（约 20 分钟）

### 1.1 系统与驱动前置

| # | 检查项 | 命令（在 **PowerShell** 中） | 预期 |
|---|---|---|---|
| 1 | Windows 版本 | `winver` | **Windows 11**，或 Win10 **21H2 及以上** |
| 2 | WSL 版本 | `wsl --version` | 有输出且 `WSL 版本: 2.x`；报错则执行 `wsl --update` |
| 3 | 发行版与版本 | `wsl -l -v` | 存在 Ubuntu-22.04，`VERSION` 列为 **2**（若是 1，执行 `wsl --set-version Ubuntu-22.04 2`） |
| 4 | NVIDIA 驱动 | 打开 **NVIDIA 控制面板 → 帮助 → 系统信息** | 驱动版本 **≥ 470**（建议用最新 Game Ready 或 Studio） |

> 若尚未装 WSL：`wsl --install -d Ubuntu-22.04`，装完重启。
> 若 `wsl -l -v` 里没有 Ubuntu-22.04：`wsl --install -d Ubuntu-22.04`。

### 1.2 资源配额（★ 建议做，否则可能 OOM）

**FlashAttention 编译非常吃内存**。在 Windows 用户目录建 `C:\Users\<你的用户名>\.wslconfig`：

```ini
[wsl2]
memory=32GB
processors=12
swap=8GB
```

> 说明：`memory` 建议给到主机内存的一半以上（编译期峰值可超 16GB）；`processors` 建议 ≥8。
> 改完执行 `wsl --shutdown`，再重新进入 WSL 生效。
> 主机内存 ≥64GB 时可直接给 32GB；若主机只有 32GB，给 20GB 并把 swap 提到 16GB。

### 1.3 磁盘空间（★ 容易踩）

- WSL2 的虚拟磁盘 `ext4.vhdx` **只增不减**，删文件不会自动缩容。
- 本任务需要：权重 ~10GB + 素材/视频输出 ~20GB + conda 环境 ~15GB → **预留 ≥100GB 空闲**。
- 检查：进入 WSL 后 `df -h ~`

### ★ 自检点 A

在 **WSL 终端**（不是 PowerShell）里执行：

```bash
nvidia-smi
```

**预期**：输出一张表，明确列出你的 NVIDIA 卡型号（**RTX 4070 应为 `8188MiB` 左右；RTX 4090 为 `24564MiB` 左右**）、CUDA Version 12.x。**显存 ≥8G 即为合格档位。**

**若报 `command not found` 或看不到 NVIDIA 卡** → 停，先看 §6 的 F-1 / F-2，不要继续。

---

## 2. D-1 准备日（约半天）

> 以下命令**全部在 WSL 终端内执行**，且先 `cd ~`。

### 2.1 建工作目录（★ 注意路径）

```bash
mkdir -p ~/d0 && cd ~/d0
pwd          # 预期：/home/<用户名>/d0   —— 必须以 /home 开头，不能是 /mnt/c/...
df -h .      # 预期：文件系统为 ext4（若显示 9p / drvfs，说明你在 /mnt 下，立刻换目录）
```

### 2.2 装 Miniconda

```bash
cd ~/d0
wget https://repo.anaconda.com/miniconda/Miniconda3-latest-Linux-x86_64.sh -O miniconda.sh
bash miniconda.sh -b -p ~/d0/miniconda3
~/d0/miniconda3/bin/conda init bash
source ~/.bashrc
conda --version
```

### 2.3 建 Python 环境并装 PyTorch

```bash
conda create -n flashhead python=3.10 -y
conda activate flashhead
pip install torch==2.7.1 torchvision==0.22.1 --index-url https://download.pytorch.org/whl/cu128
```

**验证 GPU 可用（不要跳过）**：

```bash
python -c "import torch; print(torch.__version__, torch.cuda.is_available(), torch.cuda.get_device_name(0))"
```

**预期**：`2.7.1+cu128 True ` 后面跟你的卡型号（如 `NVIDIA GeForce RTX 4070` / `RTX 4090`）
**若 `False`** → 看 §6 的 F-3。

### 2.4 装 CUDA Toolkit（★ FlashAttention 编译必需）

```bash
conda install -c nvidia cuda-toolkit=12.8 -y
nvcc --version          # 预期：Cuda compilation tools, release 12.8
```

> **若上面的 conda 命令装不上**，改用 apt 方式（较慢但可靠）：
> ```bash
> wget https://developer.download.nvidia.com/compute/cuda/repos/wsl-ubuntu/x86_64/cuda-keyring_1.1-1_all.deb
> sudo dpkg -i cuda-keyring_1.1-1_all.deb && sudo apt-get update
> sudo apt-get install -y cuda-toolkit-12-8
> ```

### 2.5 拉取引擎代码

```bash
cd ~/d0
git clone https://github.com/Soul-AILab/SoulX-FlashHead
cd SoulX-FlashHead
pip install -r requirements.txt
pip install ninja
```

> ⚠️ 注意仓库名：官方是 **`Soul-AILab/SoulX-FlashHead`**。GitHub 上另有一个 `seven-ocean/SoulX-FlashHead`（fork，**不是官方**），不要拉错。

### 2.6 装 FlashAttention（二选一）

**方案 A：直接装预编译 wheel（★ 推荐，省 1–2 小时）**

去 `github.com/Dao-AILab/flash-attention/releases/tag/v2.8.0.post2`，下载匹配 **torch2.7 + cu12 + Python3.10 + Linux x86_64** 的 wheel（文件名含 `cp310`、`torch2.7`、`cu12`），然后：

```bash
pip install /path/to/下载的.whl
```

**方案 B：源码编译（耗时长，需 nvcc 与充足内存）**

```bash
pip install flash_attn==2.8.0.post2 --no-build-isolation
```

编译期间内存峰值可达 16GB+，若被杀进程 → 回 §1.2 提高 `.wslconfig` 的 `memory` 与 `swap`。

### 2.7 装 SageAttention（可选，实时提速用）

```bash
pip install sageattention==2.2.0 --no-build-isolation
```

> 实时档（Lite 单卡 96 FPS）依赖 SageAttention；若编译困难可先跳过，Day 1 先跑通再补。

### 2.8 装 FFmpeg

```bash
sudo apt-get update && sudo apt-get install -y ffmpeg
# 或免 root： conda install -c conda-forge ffmpeg=7 -y
ffmpeg -version | head -1
```

### 2.9 下载模型权重（★ 必须先设镜像）

```bash
export HF_ENDPOINT=https://hf-mirror.com     # ★ 国内不设这一行，下载会卡死
pip install "huggingface_hub[cli]"

cd ~/d0/SoulX-FlashHead
huggingface-cli download Soul-AILab/SoulX-FlashHead-1_3B --local-dir ./models/SoulX-FlashHead-1_3B
huggingface-cli download facebook/wav2vec2-base-960h --local-dir ./models/wav2vec2-base-960h
```

**检查权重完整性**：

```bash
du -sh ./models/*
# 预期：SoulX-FlashHead-1_3B 约数 GB（内含 Model_Lite / Model_Pro 两个子目录）
ls ./models/SoulX-FlashHead-1_3B
```

> 建议把 `export HF_ENDPOINT=https://hf-mirror.com` 写进 `~/.bashrc`，避免新终端忘记。

### 2.10 准备测试素材

| # | 素材 | 要求 | 放置位置 |
|---|---|---|---|
| 1 | 测试音频 | **10–30s 中文普通话干声**（可用 TTS 生成） | `~/d0/assets/test_audio.wav` |
| 2 | 导览话术 | **20–60 字**真实导览词（用于端到端观感判定） | `~/d0/assets/script.txt` |
| 3 | 身份锚点参考图 | `avatar/guide01/identity_ref/guide01_v1_三视图_即梦_2026-09-27.jpg`（从项目仓库取） | `~/d0/assets/guide01_v1.jpg` |
| 4 | 展馆环境参考图 | 背景 / 光照参考，用于 AIGC 素材背景匹配 | `~/d0/assets/venue_ref.jpg` |

> **取文件提示**：把文件从 Windows 拷进 WSL 用 `cp /mnt/c/Users/<你>/Desktop/xxx.jpg ~/d0/assets/` —— 拷贝可以走 `/mnt/c`，但**运行必须在 `~/d0`**。

### ★ 自检点 B

```bash
conda activate flashhead
cd ~/d0/SoulX-FlashHead
python -c "import torch, flash_attn; print('torch', torch.__version__); print('flash_attn', flash_attn.__version__)"
ls ./models/SoulX-FlashHead-1_3B
df -h ~ | tail -1
```

**预期**：torch 与 flash_attn 版本正常打印；权重目录存在且非空；根目录剩余空间 >50GB。
**全部通过 → D-1 完成。**

---

## 3. Day 1 · 环境打通与自有形象出片

### 3.1 跑通官方示例（只验证环境，不代表 D0 通过）

```bash
cd ~/d0/SoulX-FlashHead
conda activate flashhead
bash inference_script_single_gpu_lite.sh
```

**预期**：产出一段口型视频（Lite 版）。记录：
- 是否成功出片：☐ 是 ☐ 否（记录报错全文）
- 单次生成耗时：______ 秒
- **冷启动耗时**：______ 秒（首次运行，与稳态差异极大，必须单独记）

### 3.2 生成自有形象定妆照（AIGC）

用已到手的商用 API（**Qwen Image 走阿里云百炼 API**；**即梦走火山引擎 API**）生成 1 张写实定妆照：

- 以 `guide01_v1.jpg`（三视图）为**身份锚点**
- **必须固化「形象圣经」**（《AIGC形象与素材生成规范》§1.1）：身份块**冻结**、服装块少变、场景块可变、负向块固定；生成过程**逐字复用、绝不改写**
- 命名：`guide01_v1_定妆照_a`
- 输出规格：**竖屏 1080×1920**，正面半身，人物居中，视线与镜头同高

> ⚠️ **API 账号形态提醒**（D0 启动包 §0）：**必须用 API 调用**生成，不要用网页控制台手动出图 ——
> ① 网页免费账号的内容仅限**个人非商业用途**；② 网页版带平台水印；③ 无法批量与留痕。
> 另：**Qwen Image 的开源权重版是非商用许可**，不要自部署权重，**走百炼 API**。

### 3.3 产出高清单视图（引擎输入）

把定妆照裁/生成为：**1080×1920 正面半身**（头至胸/腰），确保：
- 无耳麦等遮挡嘴部的物件（**这条很关键**——guide01 参考图的耳麦细杆靠近嘴角，`talk_*` 会出伪影；必要时先出一版**无耳麦**的）
- 光照与目标展馆环境匹配
- **直接出成片，不需要绿幕抠像**

### 3.4 用自有形象跑口型流程

```
文字话术 → TTS 合成音频 → 送入引擎 + 高清定妆照 → 口型视频
```

### 3.5 Day 1 验收

**通过标准**：能用 **AIGC 生成的定妆照**产出口型视频，画面 **无重影、无牙齿撕裂、无面部抖动**。

| 检查项 | 结果 |
|---|---|
| 自有形象出片成功 | ☐ 是 ☐ 否 |
| 无重影 | ☐ 通过 ☐ 不通过 |
| 无牙齿撕裂 | ☐ 通过 ☐ 不通过 |
| 无面部抖动 | ☐ 通过 ☐ 不通过 |
| 冷启动耗时（秒） | |
| 稳态单段耗时（秒） | |

---

## 4. Day 2 · T4 延迟实测 + 形象一致性（核心判定日）

### 4.1 T4 打点（≥100 次样本）

**打点定义**（D0 计划 §2.1）：

```
T3'  音频切片送入引擎的时刻
T4a  首帧推理完成时刻
T4b  首帧编码完成、可下发时刻
T4  = T4b − T3'
```

**已备好打点器**：`D0技术验证/tools/t4_timer.py`（拷到 `~/d0/tools/`）。先自检：

```bash
mkdir -p ~/d0/tools && cp /path/to/t4_timer.py ~/d0/tools/
cd ~/d0/tools && python t4_timer.py --selftest
# 预期：打印若干 turn 后给出 PASS 与「样本量 <100」提示 —— 说明工具正常
```

**插桩**（改推理脚本，照抄顺序）：

```python
import sys; sys.path.insert(0, "/home/<你>/d0/tools")
from t4_timer import T4Timer

timer = T4Timer(warmup_runs=5)      # 前 5 轮记为冷启动，不计入稳态统计

# ---- 每轮 ----
timer.mark_audio_in()               # 音频切片送入引擎
first_frame = engine.infer(chunk)   # ← 你的推理调用
timer.mark_first_frame()            # 首帧推理完成
payload = encoder.encode(first_frame)
timer.mark_encoded()                # 首帧编码完成、可下发
timer.end_turn()                    # 收口落样本

# ---- 收尾 ----
timer.report("t4_report.txt")
timer.dump_csv("t4_samples.csv")
```

**要求**：连续跑 **≥100 轮**（不是 100 帧，是 100 次「切片→首帧可下发」）。

### 4.2 T4 判定

| 指标 | 目标 | 不可逾越 | 实测 | 判定 |
|---|---|---|---|---|
| **T4 P95** | ≤300ms | ≤500ms | | ☐ |
| T4 P50 | — | — | | |
| 稳态帧率 | ≥25fps | ≥20fps | | ☐ |
| 连续 30 分钟无显存泄漏 | 显存平稳 | 无 OOM | | ☐ |

> **不许只记平均值。** 展馆体验由最差的那几次决定，**P95 才是判定依据**。
> **冷启动与稳态必须分开记**（打点器已自动分离）。

**30 分钟显存稳定性测试**：

```bash
# 另开一个 WSL 终端，每 30 秒采一次
for i in $(seq 1 60); do nvidia-smi --query-gpu=memory.used,temperature.gpu --format=csv,noheader >> ~/d0/gpu_watch.csv; sleep 30; done
```

跑完把 `gpu_watch.csv` 交回 —— 显存曲线平稳、无爬升即为通过。

### 4.3 形象一致性验证

| # | 步骤 | 通过标准 | 结果 |
|---|---|---|---|
| 1 | 产出 **≥9 张参考**（3 角度 × 3 表情：正面/三分之四/侧面 × 中性/喜/思） | 跨参考人脸相似度达标（ArcFace 类指标） | |
| 2 | 产出 **6 类情绪底片**（happy / curious / sorry / welcome 等） | 同一形象、**无「换人感」** | |
| 3 | 产出 **3 段动作片段**（`greet_wave` / `bow` / `point_screen`） | 手部无多余指、无融化；面部无漂移 | |
| 4 | **口型区干扰项排查**（耳麦细杆靠近嘴角） | `talk_*` 嘴部无遮挡伪影；必要时出「无耳麦」版 | |
| 5 | 相邻素材切换：`talk_a → greet_wave → listen_nod` | 无跳位、无亮度跳变 | |
| 6 | 记录**单形象完整生产工时** | 形成可复制的工期基线 | |

> **一致性不达标的处置顺序**（不要一上来就上 LoRA）：
> ① 增加参考图数量与角度 → ② 改用多参考条件（Flux 2 等）→ ③ 对 15–30 张做 LoRA 微调。

### 4.4 三种降级策略实测（仅当 T4 超标时做）

| 策略 | 做法 | 记录项 | 结果 |
|---|---|---|---|
| 提高预生成覆盖率 | 离线烘焙成片，命中即播（≤0.3s） | 覆盖率测算 | |
| 降低实时分辨率 | 720p → 540p 推理，终端放大 | 画质损失主观评分 | |
| 抽帧 + 插值 | 降低推理帧率，中间帧画面插值 | 观感是否可接受 | |

### 4.5 Day 2 必须回答的三个问题

1. **T4 能否 ≤300ms？** 实测 P95 = ______ ms
2. **形象一致性是否达标？** ☐ 是 ☐ 否（不达标的处置路径：______）
3. **若 T4 超标，采用哪种降级策略、代价是什么？** ______

---

## 5. Day 3 · 并发、合规与判定

### 5.1 多终端并发（1 / 2 / 3 路）

| 并发数 | 单路帧率 | T4 (P95) | GPU 利用率 | 显存占用 | 判定 |
|---|---|---|---|---|---|
| 1 路 | | | | | |
| 2 路 | | | | | |
| 3 路 | | | | | |

**通过标准**：3 路并发下帧率 ≥20fps、T4 ≤500ms、显存平稳。
**产出结论**：**单卡可支撑终端数 = ______**（此项直接决定硬件配置表与报价；不足则写明 ×加卡 / ×云渲染池 的扩展边界）。

### 5.2 素材与标识合规（D0-4）

- ☐ 首批 **18 段素材**按《AIGC形象与素材生成规范》§三清单生成并入库
  （**素材名即驱动协议的动作 ID，改名会断链** —— 必须严格按清单命名）
- ☐ **显式标识**：画面角标 / 界面提示模板
- ☐ **隐式标识**：素材元数据 AIGC 字段 + 水印；**导出即写入，不可事后补**
- ☐ 标识写入流水线验证：导出的素材与成片**均含隐式标识**，且**不可被常规复制剥离**
- ☐ 输出《AI 生成内容标识说明》交付件模板
- ☐ 音色定制链路确认（CosyVoice 2 / GPT-SoVITS，**不采集真人干声**）
- ☐ 日志留存方案（依规 **≥6 个月**）

> 依据：《人工智能生成合成内容标识办法》（2025-09-01 施行）+ GB 45438-2025。

### 5.3 许可尽调收口（D0-5）

**已核实部分**（见 D0 启动包 §5，可直接引用）：SoulX-FlashHead **代码 = Apache-2.0** ✅；Qwen Image 走**百炼 API** 内容权属归用户 ✅；即梦须用**企业版/API**，个人免费账户不适用商用 ⚠️。

**本机无法完成、须由产品/法务收口的 🔴 项**：
1. **SoulX-FlashHead 权重许可** —— README 通篇未提 License 与商用授权
2. **上游 Wan2.1**（SoulX 的 base model）许可
3. **上游 LTX-Video**（Lite 版 VAE 来源）许可

> 若工程师掌握额外信息可一并记录；否则标记「待法务」，不影响 D0 的技术判定。

### 5.4 判定汇总

把结果填进 `D0-启动包…V1.0.md` 的 **§6 判定汇总表**（D0-1 ~ D0-5），并给出最终判定：

☐ 路线成立，进入 W1–W10 开发　☐ 路线需调整（记录调整项）　☐ 路线不成立，回退评估卡通档 / B 或旗舰档

---

## 6. 故障排查手册（WSL2 专项）

| # | 现象 | 原因 | 处理 |
|---|---|---|---|
| **F-1** | `nvidia-smi: command not found` | Windows 侧未装 NVIDIA 驱动，或没重启 | 在 **Windows** 装最新 NVIDIA 驱动（≥470）→ 重启 → `wsl --shutdown` 后重进 |
| **F-2** | `nvidia-smi` 能跑但看不到 NVIDIA 卡 | WSL 是 v1；或驱动过旧 | `wsl -l -v` 确认 VERSION=2；`wsl --update`；确认 Windows 驱动 ≥470 |
| **F-3** | `torch.cuda.is_available()` 返回 `False` | PyTorch 装成了 CPU 版 | 重装：`pip install torch==2.7.1 torchvision==0.22.1 --index-url https://download.pytorch.org/whl/cu128` |
| **F-4** | 权重下载极慢 / 卡死 | 未设 HF 镜像 | `export HF_ENDPOINT=https://hf-mirror.com`（**并写进 `~/.bashrc`**）后重试 |
| **F-5** | **一切操作都特别慢**（加载、写视频） | **代码放在了 `/mnt/c/` 下** | ★ 立刻迁到 `~/d0/`，重跑。这是最常见且最致命的错误 |
| **F-6** | 编译 flash_attn 时进程被 kill | 内存不足 | 改 `.wslconfig`：`memory=32GB`、`swap=16GB` → `wsl --shutdown` 重进；或改用预编译 wheel（§2.6 方案 A） |
| **F-7** | `nvcc: command not found` | 未装 CUDA Toolkit | 回 §2.4 |
| **F-8** | 显存报 OOM | 分辨率/批量过大，或并发过多 | 降分辨率（720p→540p）、减并发；确认无残留进程占显存 |
| **F-9** | WSL 磁盘满 / `ext4.vhdx` 巨大 | vhdx 只增不减 | 清理无用权重与输出；必要时 `wsl --shutdown` 后用 `diskpart` 压缩 vhdx |
| **F-10** | 口型视频有嘴部伪影 | 参考图嘴部被遮挡（耳麦细杆） | 出一版**无耳麦**的参考图重试 |
| **F-11** | 多轮生成后画质劣化 / 人物变形 | 长序列身份漂移 | 检查是否用了 Lite 权重跑超长序列；按 §4.4 记录并评估降级策略 |
| **F-12** | 生成的视频带平台水印 | 用了网页版而非 API | 改用百炼 / 火山引擎 **API** 调用（网页免费版内容亦不适用商用） |

---

## 7. 交付物清单（做完交回这 5 份）

| # | 交付物 | 形式 | 说明 |
|---|---|---|---|
| 1 | **T4 报告** | `t4_report.txt` + `t4_samples.csv` | 打点器直接产出，含 P50/P95 与冷启动分离 |
| 2 | **显存监控** | `gpu_watch.csv` | 30 分钟曲线数据 |
| 3 | **自有形象成片** | 视频文件 | 用 AIGC 定妆照生成的口型视频（Day 1） |
| 4 | **素材与参考集** | 目录 | ≥9 张参考 + 6 类情绪底片 + 3 段动作片段 + 18 段素材（含标识） |
| 5 | **D0 判定汇总** | 填好的 `D0-启动包…V1.0.md` §6 | D0-1 ~ D0-5 五项结论 + 最终判定（路线成立 / 需调整 / 不成立） |

**交回位置**：项目仓库 `D0技术验证/` 下（或按实际约定）。

---

## 8. 常见坑速查（做之前扫一眼）

| 坑 | 规避 |
|---|---|
| 用官方示例效果判断自家形象效果 | 必须用**自生成形象**复测，参考图质量直接决定口型与一致性 |
| 只测平均延迟不测 P95 | **必记 P50/P95**，展馆体验由最差那几次决定 |
| 忽略显存泄漏 | 长跑 30 分钟看曲线（展馆是 8–12 小时连续运行） |
| 冷启动耗时未计入 | 首次推理与稳态差异巨大，**分开记录**（打点器已自动分离） |
| 忽略身份漂移 | 每段素材都比对参考集相似度，不能只看「好不好看」 |
| 手部伪影漏检 | 大幅动作（挥手 / 指引）**逐帧抽检**手指数量与形状 |
| 生成模型许可只看代码 | **权重许可与训练数据合规单独核**（本轮已发现 Qwen 开源权重版为非商用） |
| 忘记 AI 标识 | 生成即写隐式标识，成片即叠显式标识，**不可事后补** |
| 认为「跑通 = 能用」 | 通过标准是「主观观感可过关」，需现场大屏回放评测 |
