
## ⚠️ 项目当前路线（2026-10-15 修订，务必先读）

**数字人路线 = 「2D 实时视频 + AIGC 虚拟形象」+「算力不依赖 GPU 硬件」。**
- 方案权威文档：**`01.展馆AI导览员_产品与技术方案_V3.2.md`**（取代 V3.1 / V3.0）；D0 执行包在 `D0技术验证/`
- **算力与设备门槛权威文档：`17.算力架构与设备适配方案（低门槛·四档部署）V1.0.md`**
- 形象来源：**AIGC 生成（不采集真人）**；动作素材 = AIGC 生成/动作迁移 + 视频层状态机
- **算力：四档部署 DP-A/B/C/D**（**裁决 34**）——**产品不得依赖 GPU 硬件，尤其不得依赖 4090 类高端消费卡**；须在普通 PAD / Mac 笔记本 / RTX 4070 8G 上可用
  - **DP-A** 单机自足（x86 + NVIDIA **4070 8G 起**，**1 路**）｜**DP-B** 单机自足（**Apple Silicon**，**达标 = M4 Pro/Max 及以后**，M1–M3 仅预生成 —— 裁决 39）｜**DP-C** 瘦客户端 + 边缘服务端（**推荐主力**，终端零算力）｜**DP-D** 纯云
  - **旧「路径乙 = 4090 一机两用」已作废**；4090 降为**可选加速**（离线形象批量生产 / 基准对照），**不是任何一步的前置**
- 主力口型引擎：**SoulX-FlashHead Lite**（官方标注 **GPU 8G+ / 适配 RTX 4070 及以上**，峰值 5.8–6.4G → **8G 只够 1 路**）；**Apple Silicon 侧用 `mlx-community/MuseTalk-1.5-fp16`（MIT 可商用；模型卡称 M 系列 >25fps、峰值 ~7GB）**；编排参考 LiveTalking（Apache-2.0）
  - ⚠️ **模型卡的「>25fps」是 M5 Max 级数字；2026-10-15 本机 M1 Max 实测已破 → 见下「★ D0-B 实测结论」**
- 合规：AI 生成内容须显式+隐式标识（《标识办法》2025-09-01 + GB 45438-2025）
- **红线：体验门槛不因硬件降档而下调**（裁决 32 继续有效）—— **降档 ≠ 降标准**；每档必须明示体验差异；**DP-D 不得作为唯一交付形态**
- **★ 评价轴（裁决 37 / 37-a，2026-10-15）：唯一评价轴 = 交互自然度；技术栈不参与评分**
  - **权威文档：`18.数字人交互自然度验收标准（五维·技术中立）V1.0.md`** —— 用户 2026-10-15 决策：「数字人产品交互追求交互自然流畅，尤其是人物表情、嘴形自然、头部身体手部等动作自然，**不追求是不是 3D 技术、UE 平台**」
  - **五维（等权）**：**V1 表情 / V2 嘴形·口型 / V3 头部（含视线）/ V4 身体·躯干 / V5 手部**，各 **≥4.0/5**；**任一维 <3.5 → 整体 NO-GO（不看平均分，木桶制）**。理由：**观众不会「平均」—— 一只融化的手会毁掉一段完美讲解**
  - **四项时序要件（一票否决）**：T-a 口型相位（≤80ms）／T-b 起手时机（先/同开口起手）／**T-c 停口收势**（打断 ≤300ms 声画同停且口型归零，**禁止「声音停了还在比划」**）／T-d 切换连续性（200–300ms 交叉淡化）
  - **三层判定**：L0 机制级（素材红线 + 禁止静默回退）→ L1 客观（T4/同步/帧率）→ L2 主观人评，**任一层不过即停**
  - **技术中立硬条款**：禁止用「技术先进性」抵扣自然度失分；禁止以「是 2D 方案」豁免五维判定；禁止用技术名词（`MetaHuman`/`BlendShape`/`A2F`）替代自然度证据。**反向条款**：不禁止 3D/UE —— 若客户明确要求且五维能过则可用，但**它是需求拉动的选项，不是产品内部追求**
  - **与既有裁决是细化不是替代**：32（G7 不降级）**门槛收紧不放松**；34（算力）**降档不降自然度门槛**（执行手段 = `17` 的 `experience_delta` 必填）；17（R1 路线）**强化** —— 不再是「2D 比 3D 好」，而是「技术谁都不加分，只看五维做没做到」
  - **`01 V3.2` 已补 R9**（§0.1 五条→六条）；§0.2 改按「自然度失效点」重述（**UE 路线的 6 行实测可直接映射到五维**，证明「换路线」与「定评价轴」是同一件事）；新增 §4.6 自然度验收
- **★ 全流程 · 听觉 · 环境衔接（裁决 38 / 38-a / 38-b，2026-10-15）：合格单位从「一轮」升为「一场」**
  - **权威文档：`19.导览全流程与环境联动验收标准（五阶段·七子系统）V1.0.md`** —— 用户 2026-10-15 决策：「和观众交流过程尽可能模拟真实场景，从打招呼开始一直到导览讲解、问答咨询全过程，**声音自然无 AI 感**、问答交互自然流畅；系统后台和**场景（位置）、内容（数据）、灯光、音响、播放控制、音量控制**等衔接流畅」
  - **分工（务必分清）**：**`18` 管「一个人像不像人」**（五维视觉 + 听觉轴 + 时序）；**`19` 管「一场导览像不像真人带团」**（五阶段 + 环境联动）；**`17` 管「在哪跑」**。三者互不替代
  - **五阶段**：**S1 迎接·识客 → S2 定向·试探 → S3 导览讲解 ⇄ S4 问答咨询 → S5 收束·告别**，各 ≥4.0/5，**任一阶段 <3.5 即 NO-GO**
  - **阶段无缝四要件（一票否决）**：**F-a 无模式提示**（禁提示音/复位动画/重新唤醒）／**F-b 无客服腔**（黑名单：请问还有什么可以帮您 / 正在为您查询 / 抱歉我没听懂请再说一遍）／**F-c 记忆连贯**／**F-d 退出自然**（不硬跟随、不突兀静音）
  - **环境衔接七子系统 E1–E7**：E1 场景·位置（内容提前就位，`Current Exhibit` ≥99%）／**E2 内容·数据（屏幕与口述同源同版本，`Wrong Media = 0`）**／**E3 灯光（先于或同步于指向动作，禁「手已指灯未亮」）**／E4 音响（自适应平滑、不啸叫、AEC 参考端回送）／**E5 播放控制（打断 ≤300ms 声画同停、恢复续播不从头）**／E6 音量控制（系统/TTS/媒体**三层互不覆盖**，不破坏口型相位）／E7 后台·中控（越权 = 0、**静默失败 = 0**）
  - **联动流畅 = 三件事（缺一即不达标）**：**L-a 时机对（指令前置，说到即发生）／L-b 过渡平滑（渐变非硬切）／L-c 可恢复（设备不响应时讲解不中断且留痕）／L-d 不抢戏**
  - **★ 两条禁止混淆**：① **阶段（跨轮）≠ 状态机状态（轮内）** —— 12 态管「一轮之内」，五阶段管「一场之内」；**禁用「12 态已跑通」代替「全流程已验收」**；② **「接了设备」≠「联动流畅」**（同「已接入某技术」≠「已达成自然度」）
  - **听觉轴在 `18` §2.3**（不在 `19`）：**A1 韵律与重音 / A2 停顿与呼吸 / A3 语气词与人味 / A4 无合成痕迹**；门槛沿用 `Natural Speech ≥4.2/5`，木桶线 3.5；**必须先单独盲听**（不配画面）—— 有大画面时人耳对音质容忍度显著上升。`18` 另新增 **T-e 语音分段拼接**（一票否决）
  - **不新增 Gate**：G5 增补 E1–E7 与「静默失败 = 0」；G7 增补听觉轴 + F-a~F-d + C-a~C-d；SPACE-G1 增补 L-a~L-d；**W5 起必须做「整场走查」**（`19` §10.1，不得只抽单轮）；`Barge-in` / `18` T-c / `19` E5 是**同一物理事件的三个视角**，验收报告**只计一次**但三处判据都要满足
  - **`01 V3.2` 已补 R10**（§0.1 六条→七条）+ 新增 **§4.7 全流程与环境衔接** + §5.1 加「12 态 vs 五阶段」口径澄清；`17` 的 `experience_delta` **覆盖范围从自然度差异扩展到联动差异**；`10 总表` 升 **rev.15**（§2.5 裁决 38 + §24 执行记录）
- **★ 契约口径（裁决 36，2026-10-15）：仓库内并存两套 `contracts/`** —— **A 区** `museum-realtime/contracts/`（**7 份 · 编排骨架契约 · 唯一真相源 · 对外口径**）↔ **B 区** `Ai-museum-Guider-GPT/museum-ai-guide/contracts/`（**34 份 · 并行实现的服务间契约 · 域内细节自留** + **3 份 `legacy/` 隔离定义**；合计 37 份 schema）。两区各有一份 `README.md` 边界说明。
  - **3 份同名冲突已于 2026-10-15 第一批收敛完成**（`agent-request` / `event-envelope` / `interaction-plan` **逐字对齐 A 区**，旧定义入 `legacy/` 并登记消费者与退出条件；新增 `canonical/` 4 份 A 区副本 + **2D 边界校验** `museum_agent.canonical.validate_canonical` + 跨区一致性测试）。收敛由 **B 区实现侧并行执行，并引用了本仓新写的「裁决 36」**。
  - **36-a（原红级）已降为「已处置」**；**唯一遗留**：`legacy/` 三个消费者的**实际迁移**（2D Director / clip 白名单 / 轮次序号分配器）—— **迁移前不得宣称跨区接入已完成**，不得把 `gesture` 自动映射为未经审核的 `clip_id`

### ★ D0-B 实测结论（2026-10-15，M1 Max / 32GB）—— **D0-B 在 M1 Max 上不通过（帧率 + 画质双杀）**

**权威记录：`D0技术验证/D0-B环境搭建记录（Apple Silicon·MLX）V1.0.md`（内部 **V1.4**）。环境已全部打通并出片。**

| 判据（D0 计划 §2.1 + Day-1 画质） | 门槛 | 实测 | 判定 |
|---|---|---|---|
| 稳态帧率（**序列级**；30min 长跑均值 **12.27**） | ≥25（**不可逾越 ≥20**） | **7.9 / 11.5 fps**（同配置两次整段运行，波动 45%） | ❌ **不通过** |
| T4 首帧可下发 | ≤300ms | **P95 117.9 ms** | ✅ 通过 |
| 峰值内存 | ≤10G | 5.7–8.0 GB；30min 无泄漏（active/cache 恒定） | ✅ 通过 |
| **Day-1 画质**（无重影/无牙齿撕裂/无面部抖动） | 大屏可过关 | **嘴部结构丢失**（无牙齿无唇形，糊块） | ❌ **不通过** |

- **⚠️ 帧率口径（V1.3 更正）**：早先的「最优 12.9 fps」是**单批重复测量**口径（缓存全命中，乐观上限）；
  **判定一律用序列级口径**（一次渲染完整片段），且须多轮取中位（过程间波动 45%，疑似热节流）。
- **帧率根因 = M1 Max GPU 算力上限**。VAE.decode 71.6ms/帧（63%）> UNet 28.5ms；VAE 里 256² 卷积占 77%；
  孤立 conv2d 能跑 fp16 峰值（21.2 TFLOPS）的 84–103% → MLX 算子没问题。外推 M4 Max（2.0–2.5×）26–32 fps，**须实测**
- **画质根因（隔离实验定界）**：音频特征 fp32 全有限（曾报的 inf 是 fp16 统计溢出误报）；
  **VAE 解 ref latent PSNR 29.87dB（VAE/缩放/解码链路无罪）；UNet 输出下半脸糊（零音频也糊）**；
  裁剪 340–560 四档均糊（非对位）。与 MuseTalk-1.5 官方局限一致（256² 架构上限、唇形唇色保不住），
  **但无法排除 MLX 移植损失**（config 仅 fp16 自洽校验）→ **P0：D0-A PyTorch 原版同素材对照**（兼做 D0-D 引擎一致性）。
  MetaHuman 参考图首片同样糊嘴；社区标准补救 = GFPGAN/CodeFormer 修复 + 融合边界参数
- **降级策略定量（D0 §2.3）**：① 预生成 **RTP 2.44×**（GPU 占 89%），10s 音频等 24s → 仅离线烘焙；
  ② **降分辨率不适用**（CPU 贴回编码仅占 11%，引擎固定 256²）；③ 抽帧+插值 stride 3/4 纸面实时
  （25.1/29.3 fps）但余量 <18% 吃不掉波动、且插值建立在糊嘴输出上。抽帧 GPU 提速 2.55×（非线性）
- **✅ 已裁决（2026-10-15 晚 · 用户「按建议继续」→ `10 总表` 裁决 39 / 39-a）**：
  **DP-B 实时达标档 = Apple Silicon M4 Pro / Max 及以后**（外推 26–32 fps，**⚠️ 待实测，不得作采购依据**）；
  **M1–M3 = 仅「预生成档」**；**「验证机（M1 Max，已履行）≠ 达标交付机」显式分离**；若 M4 亦不过 → DP-B 降级「纯终端」。
  **新增红线（`17` §10.2-5）**：**硬件门槛不得引用模型卡 / 厂商自称数字**（"M 系列 >25fps" 实为 M5 Max 级环境的数字）
  —— 门槛数字只采信本项目实测；未实测者标「待验证外推」；引用外部数字必须写明其原始测试环境。
  已写回：`17`（§1.2/§2/§3 订正块/§8/§9.1/§10.2/§10.3/§11 + 头部内部修订二）、`D0-验证执行计划` **V1.3**（§0.1/§0.2/§1/§3.1/§3.1c/§4.1 回填）、
  `01 V3.2` **修订四 + R11**（§0.1 七条→八条）、`10 总表` **rev.16**（§2.6 裁决 39 + §3.1 R11 + §8.1 + §9 第 33–36 项 + §25）、
  `README.md`、`D0-启动包` / `D0-作业指导书` / `11.W1`（D0 执行面逐条加注）。**D0-B 记录 V1.4 是 DP-B 门槛数字的唯一来源。**
  W2–W5 周计划中「任一档验证机」措辞**未逐条改写**（语境是「能跑测试的机器」，非「达标交付机」；现役入口已统一，见 `10` §25.4）

**★ 调优铁律（不带这两个变量会慢 2.0×，务必记住）**
```bash
export FUSION_MUSETALK_GRAPH_PATTERNS=0          # 上游默认 1 在 M1 Max 上是负优化：decode 986→557ms（1.77×）
export FUSION_MUSETALK_MLX_CACHE_LIMIT=17179869184   # 16GiB；上游建议的「不设限」本机实测最差（661ms vs 8GiB 393ms）
```
- **API 陷阱**：① 用 **`render()`** 不用 `generate_faces()` —— 后者不做 astype，fp32 输入喂 fp16 网络会被 MLX 升格 → 算力腰斩（4.38→10 fps）；② `decode_latents` 返回**已是 numpy uint8**（BGR 翻转=负步长），**不要再包 `mx.array()`**（报 negative strides）
- **生产部署**：**显式指定 batch（如 8），不依赖 `render()` 自动分块**；且达标判定必须用**序列级整段运行**口径
  （单批重复测量会把吞吐高估 ~1.5×——V1.2 曾把 8.7 vs 12.9 的差距误归因于自动分块，V1.3 已更正）
- `mx.compile` 仅 +1%~6%，可忽略。优化总账：**4.38 → 7.9–11.5 fps 序列级（单批口径上限 12.9）**，离 20fps 底线仍差约 2×
- **环境事实**：`mlx-community/MuseTalk-1.5-fp16` 在 **ModelScope 有同名仓库**（与 HF 逐字节一致，sha256 全对）；本机出口带宽 ~450 KB/s 封顶，hf-mirror 仅 42–86 KB/s 且多路并行反降速 → **一律走 ModelScope**；pip 与大下载**不可并行**（互相饿死）
- **仓库结构坑**：`fusion_mlx/__init__.py` 链式 import `mlx_lm` → 须用「空包 shim」（只设 `__path__` 不执行 `__init__`）绕过；`musetalk_mlx` 子包**自包含**（只依赖 mlx+numpy）。清华镜像**无** fusion-mlx → 走阿里云 `--no-deps`。**OpenCV 5.0 已移除 `CascadeClassifier`** → 人脸定位改标定框
- **⚠️ 人脸框标定坑（2026-10-15 闭嘴实验新发现）**：**生成带位置对框标定极其敏感** —— 框只「框住头」不够，
  必须按「**眼 ≈0.53 / 下巴 ≈0.90 of 框**」的相对比例标定（guide01 正确值）；标错时生成带会落到**眼睛**上
  （眼糊 + **嘴静止不动 = 口型失效**，比糊嘴更糟）。**核验方法：帧−参考图差分 → 生成区 bbox 是否落在嘴部**（自动、可靠）
- **闭嘴参考图实验结论（V1.4 §11.6）**：闭嘴微笑参考（图生图改同一身份）**只减症不治愈** ——
  露齿最差症状（牙齿/口内糊没）消失、唇部有结构与开合迹象，但 UNet 生成区仍是可感知糊块（256² 主因）→ **Day-1 画质仍 ❌**
  素材 `outputs/guide01_v1_smileclosed_aigc.png`（1024×1536，框 `100,58,946`）；成片 `d0b_aigc_smileclosed.mp4`（7.81 fps）

### ★ 开发环境结论（2026-10-15，回答「是否在 Windows+NVIDIA 上开发更方便」）

**「有 NVIDIA 卡」= 方便；「在 Windows 上」≠ 方便** —— 两个命题必须拆开。
- `flash-attn`：**官方只发 Linux wheel**（Windows `pip install` 报 `No matching distribution found`；源码编译几乎不可行）→ 靠社区 wheel 或改用 PyTorch **SDPA**
- `SageAttention` 2.x：**恰好相反** —— Windows 有社区预编译 wheel（`woct0rdho/SageAttention`，含 sm89=4070）；Linux 要源码编译
- **⚠️ 静默陷阱**：`transformers` 在 `flash-attn` 未真装时**静默回退**到 eager/sdpa，**不报错**，慢 10–100 倍。装完必须 `from flash_attn import flash_attn_func` 验证
- **平台排序**：Ubuntu 22.04+NVIDIA ＞ **Windows+WSL2+NVIDIA**（当前方案，= Windows 驱动 + Linux 生态）＞ Windows 原生+NVIDIA ＞ macOS
- **★ 低档回归纪律（最重要）**：主力开发可用 NVIDIA，但**每周须在 Mac（DP-B）与 PAD（DP-C）各跑一遍回归**，否则会**系统性掩盖低档问题**
- **「开发方便」≠「产品约束」**：不要因为开发机是 NVIDIA，就把产品又绑回 GPU
- 大量工作与 GPU 无关：`museum-realtime/` 是零 GPU 依赖纯 JS；契约/编排/Golden Set/文档/CMS 在 Mac 上完全够用。GPU 只对「口型引擎实测」与「DP-C 服务端」必需

### ★ 双机分工落地（2026-10-15 晚，用户决策）

- **Windows 笔记本（RTX 3080 Ti Laptop 16G）= D0-A + 全部 Node/Python 开发**；**Mac = 只留 Apple 专属（D0-B MLX / MuseumGuideUE）**
- **执行手册 = `20.开发环境迁移引导（Mac → Windows 开发机）V1.0.md`**（目录策略 / git 三坑 / 对照实验设计 / 验收清单全在里头）；迁移基线 commit `0ee7850`
- **对照素材唯一权威源 = `D0技术验证/assets/`**（参考图 = 三视图左 1/3 等分裁切 + xiaoxiao 10.58s 音频）—— **两机对照必须 sha256 对齐**；D0-B 旧 AIGC 参考图已不可复现，勿再找
- ★ **3080Ti 16G 结论 = 「上界验证（≥3080Ti Laptop 级）」，不得背书 4070 8G 档**（裁决 39 同款教训）；判 8G 档走显存约束复测
- 3080Ti 16G 加分项：可直接做 D0 §5.1 的 **2–3 路并发**；笔记本测延迟必须插电 + 最佳性能（TGP 被压则数据作废）

**下列 UE/MetaHuman 与 GuideDriver 的记录为历史资产**：UE 降级为「旗舰定制 SKU」（**裁决 37 进一步明确：是「被客户需求拉动的可选形态」，不是产品内部追求**），**不再投入继续调优**；GuideDriver 协议保留复用（作 Avatar Adapter 契约）。查阅时明确区分"历史技术备忘"与"当前路线"。

---

## 🔗 代码仓库（2026-10-14 建立）

**https://github.com/zeemen/Ai.Museum.Guider**（**私有**，默认分支 main）

- **本项目目录 `RT-3D-DigitialHuman/` 已独立成仓**（原本只是父仓库 `~/App_develop`（remote=`zeemen/wenli`）里的 untracked 子目录，0 tracked 文件）。父仓库 `.git/info/exclude` 已加 `RT-3D-DigitialHuman/` 做隔离，**勿把本项目并入 wenli**。
- 范围 = **文档 + 源码**：473 文件 / 5.1 MB（原始 31G）。`.gitignore` 排除 UE 构建产物（Saved 29G 等）、`MuseumGuideUE/Content`、3D 模型（blend/glb）、`node_modules`/`.venv`、>40M 单文件
- 未纳入的资产（UE Content、3D 模型、46M pptx）如需交付走**网盘 / Git LFS**
- ⚠️ `Ai-museum-Guider-GPT/museum-ai-guide/.git` 已改名为 **`.git.inactive`**（可逆）—— 它是 0 提交的嵌套仓库，不改名会被 git 记成 gitlink 而丢掉源码。**改名后该目录不再被忽略**，其内容（7 服务 / 30 份契约 / `docs/AC-007-120.md`）已成为本仓**受控内容**（用户 2026-10-15 决策「**保留在仓库**」）；**它是并行实现，不是本项目主线** —— 见 MEMORY 顶部裁决 36
- 日常同步：`cd RT-3D-DigitialHuman && git add -A && git commit -m "..." && git push`

---

## 🔧 D0 技术验证阶段（2026-10-15 改为**三档并行**）

**状态**：① 2026-10-14 用户确认 **商用 AIGC API 账号已就绪** → 裁决 31 条件达成；② **2026-10-15 用户决策「产品不得依赖 GPU 硬件」→ 裁决 34：4090 退出硬前提**，路径乙作废。
⚠️ **「资源就位」≠「D0 通过」**：D0 仍是**一票否决制**，但判定从「在 4090 上判」改为「**三档并行判**」。
**三档（任一档通过 → 该档可用；三档全不通过 → 才触发路线回退评估）**：
- **D0-A**：RTX **4070 8G**（Win+WSL2 或 Ubuntu）· **SoulX-FlashHead Lite**
- **D0-B**：**Apple Silicon Mac**（M 系列 ≥32G）· **MuseTalk-1.5 MLX**（**不走 CUDA**）
- **D0-C**：**瘦客户端链路**（D0-A 那台起服务端 + **普通 PAD** 浏览器）
- **D0-D**（可选）：引擎一致性对照（决定是否统一用 MuseTalk）
- **4090** = **可选加速**（离线形象批量生产 / 基准对照），**不是任何一步的前置**；一张卡都没有也能跑（形象生成走云 API + 云 GPU 按小时租）

**执行入口**：`D0技术验证/D0-启动包（执行清单·记录模板·许可尽调初步）V1.0.md`（245 行；含 D-1 + Day1–3 可勾选命令、T4 记录模板、许可尽调预填）。上位文档 = `D0技术验证/D0-验证执行计划.md`（V1.1，判定标准一字不改）。

**主力口型引擎 = SoulX-FlashHead**（Soul AI Lab / Soul App）
- 仓库 `github.com/Soul-AILab/SoulX-FlashHead`（⚠️ `seven-ocean/SoulX-FlashHead` 是 fork，非官方）；权重 HF `Soul-AILab/SoulX-FlashHead-1_3B`（含 `Model_Lite` / `Model_Pro` 子目录）；另需 `facebook/wav2vec2-base-960h`
- 1.3B 参数；**Lite 单卡 4090 = 96 FPS / 6.4G 显存 / 3 路并发**；Pro 版 4090 单卡 10.8 FPS、双卡 5090 可实时
- 环境：conda py3.10 + `torch==2.7.1`(cu128) + `flash_attn==2.8.0.post2` + `sageattention==2.2.0` + ffmpeg
- ⚠️ **`export HF_ENDPOINT=https://hf-mirror.com` 必须先设**（国内不设权重下载必卡死，D-1 最常见翻车点）

**★ 许可尽调结论（D0-5，商用前必看）**
- ✅ **SoulX-FlashHead 代码 = Apache License 2.0**（逐字核对官方 LICENSE 全文，无附加限制/无非商用/无地域限制）
- 🔴 **权重许可待确认** —— README 通篇未提 License 与商用授权，`Model_Pretrained` 写作 "for community research"
- 🔴 **上游传导待核** —— SoulX 基于 **Wan2.1**（base model），Lite 版 **VAE 来自 LTX-Video**；**许可链式传导**，最易忽略
- ✅ **Qwen Image 走百炼 API** → 合成内容知识产权归用户（《百炼服务协议》§7.5）
- ❌ **Qwen Image 开源权重版 = Qwen Research License（仅非商用）** → **必须走 API，不得自部署权重**
- ⚠️ **即梦** → 火山引擎《即梦AI服务专用条款》§3.5 生成内容权属归用户自行维护；**个人免费账户不适用商用**，须企业版/API
- ❌ Wav2Lip 系确认禁用（仅研究/非商用）
- **最低成本动作**：Day 1 发 SoulX 商用确认邮件（`yutan@soulapp.cn` / `qiaoqian@soulapp.cn` / `zhouke@soulapp.cn` / `liusiyuan@soulapp.cn`）

**D0 时间盒（V1.2）**：D-1 三档机器就绪 → Day1 **D0-A 与 D0-B 并行**打通 + AIGC 定妆照（**走云 API，不需本地卡**）→ Day2 **T4 延迟（P50/P95，两档分记；目标 ≤300ms / 不可逾 500ms）+ 形象一致性** → Day3 **档位判定 + D0-C 瘦客户端实测 + D0-D 对照** + 素材标识合规 + 许可尽调 + 结论评审。
**判定项**：**D0-A/B/C/D（档位判定）** + D0-2 形象一致性 / D0-4 素材与标识合规 / D0-5 许可尽调。
**D0 交付物**：`D0技术验证/` 下 —— 执行计划 **V1.2** ｜启动包 **V1.1**｜作业指导书（Windows+WSL2 工程师版 **V1.1**，覆盖 D0-A 档）｜`tools/t4_timer.py`（T4 打点器，已自检）｜`AIGC形象与素材生成规范.md`

## 📚 文档体系与任务索引（2026-10-13 定稿）

**六层结构**：第0层路线裁决 `01 V3.2` → 第0.5层体验方法论 `B01` → 第1层对外协议 `04/05/06` → 第1.5层体验规格 `B02` → 第2层产品引擎 `02/03` → 第3层实施交付 `B03/B04/07v2 + 07/08/09/10/17/18/19`（**算力与设备门槛以 `17` 为准**；**交互自然度（人）以 `18` 为准**；**全流程与会场衔接（场）以 `19` 为准**）

- **唯一任务口径**：`10.开发路线与周期任务总表 V3.0.md`（路线+周期+任务+Gate+RACI；**周期基线 = 5 周**）。V2.0 已就地升级为 V3.0（同名重命名，**无并行副本**）。`09.开发任务总表 V1.0` 为 I 层工作包索引（169 条 G-A~G-O），10 为 T 层执行单元（WP01–12 + 120 AI Coding Task），两者映射见 10§5.1
- **最新研发路线 = 双主线并行**：Track A AI Intelligence（说得对：Context/Knowledge/Evidence/Agent/Skills/Tools）+ Track B AI Experience（交流自然：Turn-taking/Latency/Explanation/Relevance/Voice/Gesture/Gaze/Interaction Director），在 **Response Orchestrator** 汇合。**产品最小单位 = Conversation Turn**
- **最新周期 = 5 周研发至 RC1（唯一基线，rev.3 · 2026-10-14 用户决策「整个开发计划 5 周内完成」）+ 真实展厅 Pilot 2 周另计**。原 12 周（B03/07v2）**降为延期预案**（触发条件见 10§4.5 的 T1–T4）。里程碑 M0(W1)…M4(W5 RC1)；**B04 的 5 周周次即排期依据，120 Task 无需重排**
- **执行主体（rev.3）= AI Coding 代理为主力**（人类 1–3 人，只做架构/契约/验收/Gate 判定）；门槛为「**AI Coding 并行轨道 ≥4**」，**不再要求 10–12 人核心团队**
- **七 Gate**：G1 形象与口型｜G2 实时语音｜G3 知识可信｜G4 Context｜G5 技能联动｜G6 稳定性｜**G7 自然交互（上线硬门槛）**
- **新增 P0 模块**：Turn-taking Engine、Explanation Compiler、Relevance Gate（双 Gate）、Interaction Director（六 Director）、Answer Planner、Golden Conversation Set、**Interaction Experience Lead** 角色
- **核心 KPI**：TTFMA P50≤1.2s/P95≤2.0s；Barge-in ≤300ms（**与 `18` T-c、`19` E5 同一次打点**）；Relevance ≥4.3；Natural Speech ≥4.2；**Avatar Naturalness ≥4.0（= `18` 五维视觉均值 ≥4.0 且任一维无 <3.5，木桶制；过程门 UX-G3 均值 3.8 但木桶线 3.5 不放松）**；**听觉 ≥4.2（A1–A4）**；**五阶段各 ≥4.0（`19`）**；三产品北极星 Second-turn Rate / Conversation Depth ≥2.5 轮 / Meaningful Help Rate ≥80%
- **文档口径状态（rev.2）**：`02/03/04/06/07/08` 已按 09§2 的 16 条裁决回写；`B02/B03/B04/07v2` 已按 **10§2 裁决 17** 就地改写为 2D+AIGC 口径（B02 为 2026-10-14 补做）。残留 `UE5/MetaHuman/A2F` 字样仅存在于各文档头部「修订说明」映射表与 07v2 §一历史对照，属**有意保留**。`RAGFlow` 已在 B03/B04 一并更正为「自研 Knowledge Gateway」
- **周期口径已统一（rev.3，角色反转）**：**5 周为唯一生效基线**；`B04 5 周周计划`**升为基线**，`B03 12 周 WBS` 与 `07v2`**降为延期预案**（头部均加 rev.3 块 + 12→5 折叠映射：W3←W3+W4；W4←W5+W6+W7；W5←W8~W12）。B04 §四·补 的 12 周映射（W1 001–010 / W2 011–024 / … / W12 113–120）**降为延期预案**，仅在触发 T1–T4 时启用。「抢周期预案」概念已作废。**G7 不降级**（裁决 32）
- **5 周新增裁决 29–33**：29 周期（5 周唯一基线）｜30 执行主体（AI Coding 代理）｜31 **硬前提：D0 + 商用 AIGC API 账号须 W1 内完成**，否则立即回退 12 周（T1）｜32 G7 不降级，压缩只作用于过程门节奏｜33 **范围回退顺序**（NIS→Proactive Welcome→CMS 高级审批→Analytics 高级看板→多语言→展厅多设备联动；红线：Turn-taking/Relevance Gate/Grounded/口型同步/G7）。另新增路线裁决 **R7**
- **5 周下被明示压缩的内容**（10§4.7）：Experience Hardening 并入 W5、CMS 降最小可用、UX Prototype 合并进 W1、Code Freeze 无缓冲、首轮用户测试降为 8–12 人走查（正式测试移入 Pilot）
- **W1 骨架已落地（rev.2）**：`museum-realtime/`（零依赖 Node 项目）= Conversation Skeleton + Turn-taking 契约先行。7 份 JSON Schema 在 `contracts/`（W1 冻结）；`src/adapters/` 是换真实引擎的**唯一**改动点；`npm test` → 26/26 PASS；`npm run demo` → TTFMA P50 144ms / Barge-in 26ms，W1 Gate 双 PASS。**注意**：node `--test` 必须传 glob（`test/*.test.js`），传目录会 MODULE_NOT_FOUND；macOS 的 grep 对含空格中文长文件名会静默失败，改用 Grep 工具
- **三层契约设计裁决（防路线回退）**：① 状态机跑 12 态、Avatar/UI 只读 5 态粗投影（W8 扩态不改状态机）② 所有 Schema `additionalProperties:false`，3D 遗留字段（gesture/emotion/gaze_target）被契约测试直接拦下 ③ `seq` 为 per-turn 而非全局自增
- **W1 派发包已落地（rev.4）**：`11.W1 周执行计划（日 × 轨道 · 可派发清单）V1.0.md` —— W1 的 Task 001–024 拆成 **24 个可直接派发 AI Coding 的派发包**（§0 Prompt 骨架 + §3 日×轨道排布 + §4 逐条包 + §5 已完成项复核 + §7 周五四关卡 + §8 D0 验证）。五轨道 = A 契约基建(001–006)/B 实时语音(007–015)/C 运行时编排(016–018,024)/D 形象素材(019–023)/E D0 验证(并行)。日分配 D1=6/D2=7/D3=6/D4=5。**11 条已被 rev.2 骨架覆盖**（只是复核+冻结），真正从零做的仅 12 条
- **W2 派发包已落地（rev.7）**：`13.W2 周执行计划（日 × 轨道 · 可派发清单）V1.0.md` —— B04 Task 025–048（**Truth + Context**）拆成 24 个派发包。六轨 = A 知识建模(025–029 Source/Entity/Exhibit/Term/Alias) / B 知识摄取(030–033 Hotword/PDF/DOCX/XLSX) / C 检索与网关(034–038 Gateway/EntityScoped/Keyword/Vector/Merger) / D 证据层(039–042 Object/Authority/EvidenceGate/UNKNOWN) / E 上下文与内容(043–048 四类Context/Snapshot/KnowledgePack) / **F Realtime 深化（编号外，认领 UX-G1）**。日分配 D1–D4 各 6 条。技术依据 `05`（知识/检索/证据）+ `04`（四类 Context）。**Prompt 骨架新增知识层硬约束**（断言须可回溯 source_id+authority_level；UNKNOWN→REFUSE_FACTUAL 禁补全；术语同义由馆方裁定）。**知识层不依赖 4090**，T1 触发也全部有效
- **⚠️ 10 总表 §4.3 Track A 列已校正（rev.7，重要口径）**：原 Track A 与 B04 §四 的 Task 编号块**错位一周**（W2 曾写「Intent Skeleton/Context 基础」）。**裁决 = 以 B04 §四 的 Task 编号块为准**（编号=执行 ID；「24 Task/周 × 5 周」规则）。校正后：**W2=Knowledge/Retrieval/Evidence/Context｜W3=Supervisor/SkillRegistry/6 P0 Skill/Tool/Explanation/Relevance｜W4=Interaction Director 全量/素材片段库/Media·Facility·Route/Compare·Recommend｜W5=CMS/Analytics/评测回归/Infra**。**仅 Track A 改动**；Track B / Gate 列 / §4.4–§4.7 未动（Track B 是体验线，多为编号外工作）。校正后 **Task 编号块 ↔ 周次 ↔ 派发包三者一一对应**
- **契约单一真相源（rev.5 + rev.13 双契约治理）**：**A 区**（`museum-realtime/contracts/*.schema.json`，7 份）为**唯一真相源**；文档层 = **`04` 附录 A**（event-envelope/turn-state/speech-segment）+ **`06` 附录 A**（agent-request/agent-response/avatar-command/interaction-plan），逐字段对齐；一致性由 `museum-realtime/test/contract.test.js` 自动保证。改契约须同时改 Schema + 两处附录 + 测试（仅 PA 可批）。骨架在用 type：`turn.state_changed` / `asr.partial` / `asr.final` / `agent.request` / `agent.response` / `agent.unknown` / `tts.segment` / `avatar.event`（**严格两段式**）。**B 区**（`Ai-museum-Guider-GPT/museum-ai-guide/contracts/`，**34 份 + 3 份 `legacy/`**）是并行实现的服务间契约，域内细节自留、**同名 3 份已对齐 A 区**，**不作对外口径**（裁决 36）
- **Golden Conversation Set 首版已落地（rev.6，`gc-v1.0`）**：`12.Golden Conversation Set 首版 V1.0.md` + `museum-realtime/golden/`（`gc-v1.0.jsonl` **122 组 × 420 轮** / `anchors.json` 12 锚点 / `avatar-samples.json` 6 段形象样本）+ `src/golden/golden-set.js` 校验器 + `test/golden-set.test.js` 14 项守护（`npm run golden`）。16 类场景 / 4 种行为模式（respond·clarify·proactive_welcome·recover）/ 六维 / 15 条 rubric 全覆盖；G6 显式归 Soak Test。**判定全在行为层、不含史实断言 → 馆方资料交割后只替换锚点 `facts`，剧本不改**。**注意：`gc-v1.0.jsonl` 是受控资产，不得进入知识库/prompt/训练数据**
- **反路线回退双防线**：契约层 `additionalProperties:false` 拦运行时 3D 遗留字段 + Golden Set 测试拦评测资产字段（禁 gesture/emotion/gaze_target/bone/skeleton/blueprint）
- **⚠️ 下一步待办**（10§9）：**D0 三档并行执行**（**任一档即可** —— 4070 8G / Apple Silicon Mac / 普通 PAD，**不要求 4090**）；用骨架回放剧本采集时延（需 ASR/TTS 账号）；Golden Question Set 首版（L1 层 300–500 题）与锚点 `facts` 替换（需馆方资料交割）；甲方 7 项决策 + 媒体授权可展清单 + 空间/POI 数据；RC1 判定与 Pilot 准备；**对外交付前必须闭环** SoulX 商用确认邮件 + Wan2.1/LTX-Video 许可
- **★ 本机可做项**：十项已完成（`11.`–`16.` 五份派发包覆盖 B04 全部 120 个 Task 001–120 无遗漏）；**2026-10-15 rev.12 算力变更打开三项**，**rev.13 双契约治理**：① ~~改写 B 区 `interaction-plan`~~ ✅ **已完成**（B 区侧，见上）；② ~~B 区 `event-envelope` 补 `turn_id`+`seq`~~ ✅ **已完成**；③ **落 `deployment-profile` 契约**（**落 A 区**；`17` §8.3 已把落点/字段范围/验收写清，**无外部前置**）；④ **多提供商大模型接入设计**（DeepSeek / 千问 / 豆包，**开发测试期免许可顾虑**，见裁决 35）；⑤ **`B02` 时延预算补「网络跳」一节**；⑥ **迁 `legacy/` 三个消费者到 A 区协议**（P0，36-a 最后一环）。**rev.14 评价轴定案又派生两项**：⑦ **五维 5 分制的行为锚定描述 + 反例样本集**（W3 随 AV-G1 出）；⑧ **手部区域特写采集规范 + `experience_delta` 的自然度字段确认**。**rev.15 全流程与环境衔接再派生三项**：⑨ **建反例样本集**（客服腔 / 阶段断层 / 灯光滞后 / 音量跳变 / 收束突兀 + 听觉反例：念稿腔 / 拼接断点 / 电流声）；⑩ **定 S1 迎宾等待窗口 + S5 离开超时阈值**（与 `04` Context 的 space/device 语义一并定，W5 前）；⑪ **实测回填客观阈值**（听觉拼接断点 / 响度一致性 + 联动指令前置时延 / 渐变时长，待 D0/W3 实测）。其余推进仍需外部资源。
- **W1–W5 派发包的格式契约（已定型五份，如需新增周次沿用）**：① 头部表（版本/上位依据/任务来源/技术依据/周期/执行主体）；② §0 每日节奏 + **Prompt 骨架**（W1 七条为基底，每周**只增不改**：W3 +8–12，W4 +13–17，W5 +18–22）+ 状态图例；③ §1 目标与出口（含"硬前提"）；④ §2 轨道表 + §3 日 × 轨道矩阵（**每日 6 条 × 4 天 = 24**）；⑤ §4 派发包（每包：主责/依赖/状态 + 任务说明 + 交付物 + 验收 4–5 条）；⑥ §5 可复用资产；⑦ §6 每日集成与自检；⑧ §7 周五四类人工关卡；⑨ 编号外 F 轨（认领当周的门）；⑩ 风险与触发；⑪ **口径说明**（B04 Gate ↔ 10 总表门的映射）；⑫ 与其他文档的关系
- **口径澄清的统一规则（rev.8/9/10 三次实践得出）**：① 当 B04 某周 Gate 与 `10 总表 §6.2` **时点不一致**时 → **一律「B04 Gate 降为预判 + §6.2 时点不变」**（W3 早于门、W4 晚于门，规则同一条）；② 当 B04 某周给出的是**出口 Gate**（W5 → B04 §五 RC1 七大 Gate）时 → **无时点问题，只需编号映射**，并处理两处不对应（B04 Gate 2 Turn-taking **并入 G2**；本表 **G1 形象与口型** 保留为法定 Gate，由 F-5 按 RC1 标准收紧 T4 ≤300ms）
- **10 总表 §4.7 的三处压缩口径（W5 必须遵守）**：① CMS 只做**最小可用**（能导入/能审/能发布）；② 真实用户测试**30–50 人 → 8–12 人走查**；③ 原 W10 Experience Hardening **整周并入 W5**（风险最高项）
- **W3 派发包（`14.W3 周执行计划…V1.0.md`，838 行）**：Task 049–072 六轨（A Agent 内核 / B 首批 6 Skill / C Tool 层 / D Explanation / E Relevance 与纠错 / **F AIGC 形象包 v1**认领 **AV-G1**）；日排布 6/6/6/6=24；三道门 **DATA-G1(中)+INT-G1(末)+AV-G1(末)**。**Prompt 骨架新增第 8–12 条**：Skill 不直连外部（走 Tool+授权）/ 路由不猜 / **Answer First（结构保证）** / **Relevance Gate 三态（OFF 不得作答、禁旁路）** / **反附和（=G7 硬失败）**。**两处口径**：① B04 Week3 Gate ↔ 10§6.2 `AGENT-G1`/`UX-G2` 改为**双时点判定**（W3 末预判 + W4 正式判）；② 10§5.3「落 Track B」= **验收归属**（WP07/G-H）**非「编号外」**，编号以 B04 的 063–072 为准
- **硬阻塞**：~~RTX 4090 工作站~~（**已解除**，裁决 34 —— G-A-01 口型实测改为「**任一档验证机**」：4070 8G / Apple Silicon Mac / 普通 PAD）、商用 AIGC API（Qwen Image + 即梦）、甲方 7 项决策、馆方资料交割

---

## MuseumGuideUE（UE 数字人工程，RT-3D-DigitialHuman 下）
- **引擎：UE 5.8 实际装在 `/Users/zeemenzhou/UnrealEngine/UE_5.8`**（不是 /Users/Shared/Epic Games）。权威确认方式：`~/Library/Application Support/Epic/UnrealEngine/Install.ini` 的 `[Installations]`。Changelist 58210709，约 43GB，是**已编译的 Installed Build**（`Engine/Build/InstalledBuild.txt` 存在 → UBT 只编工程侧模块）
- Epic 账号登录过的 MachineId/AccountId 在 `~/Library/Application Support/Epic/Epic Games/KeyValueStore.ini`
- 已转为 **C++ 工程**（新增 `Source/`：Target.cs ×2、MuseumGuideUE.Build.cs、GuideSelfTestCommandlet）。`.uproject` 必须有 `Modules` 段，否则模块编译成功但引擎不加载
- 工程结构坑（改结构时别回退）：① `.uproject` 缺 Modules → commandlet "could not find the class"；② 跨模块符号要标 `GUIDECORE_API`（UBT 生成的 `Definitions.<Module>.h` 里定义的 DLLEXPORT），否则 dylib 不导出 `guide::` 符号；③ 有 Public/+Private/ 时必须 `PublicIncludePaths.Add(ModuleDirectory)`；④ 成员名与类型同名会隐藏类名，要写 `guide::SeqGate Gate;`
- 验证命令（都已实跑通过）：单测 `cd Plugins/GuideDriver/Source/GuideCore && sh build_tests.sh && ./guide_core_tests`（88/88）；编译 `"$UE/Engine/Build/BatchFiles/Mac/Build.sh" MuseumGuideUEEditor Mac Development -project=... -waitmutex`；引擎内自检 `UnrealEditor-Cmd <uproject> -run=GuideSelfTest -unattended -nullrhi -nosplash -nopause -stdout`（约 25s，**必须放开沙箱**，否则卡在 DDC/ZenServer 且 ps 被禁）
- 自研插件 Plugins/GuideDriver：GuideCore 纯 C++17（零 UE 依赖，可独立 clang++ 单测）+ GuideDriver UE 适配层；协议=guide-agent/ue/驱动协议-v1.md
- **seq 语义（网关/UE/文档三方对齐）**：seq<=0 恒执行且**不推进水位线**；正数严格递增；非 control 指令按 id 幂等去重
- ⚠️ **人物写实度根因已定位并解决一半**：引擎 29 个 Preset（`/MetaHumanCharacter/Optional/Presets/`，29 个，类=MetaHumanCharacter）是真人参数化脸（1394/1397 维非零系数），原资产只有 133 维。已复制 `Aera`（韩系女）→ `MH_MuseumGuide`，身高 168 已激活、发型 `WI_Hair_M_BobStraight` 已选、assemble+保存；旧资产备份 `MH_MuseumGuide_Old`。**Core Data 已装**（Optional 齐了，警告消失）
- **MetaHuman 脚本化（ue/scripts/）**：`mh_build_candidates.py` 生成角色（可换基底预设）、`mh_render_one.py` 出预览图（环境变量 MH_PREFIX/MH_CHAR_PATH 传参，输出 `ue/previews/`）、`mh_rig_and_build.py`（Cmd：云绑定+纹理源）、`mh_build_in_editor.py`（编辑器：最终构建）。真实槽位名：Hair/Eyebrows/Beard/Mustache/Eyelashes/Peachfuzz/Outfits/Top Garment/Bottom Garment/SkeletalMesh/Character。面部=`get/set_face_model_coefficients`（1397 维）；身体约束 30 项（Masculine/Feminine 正值=女）。Optional 后装要 `scan_paths_synchronous(force_rescan=True)` 否则注册表过期。**预设年龄差很大：Sook-ja 是老年女，Aera 才是年轻东亚女**
- **自动化出图 5 坑**：① UnrealEditor-Cmd 在 Mac 永远 NullRHI → 必须完整 UnrealEditor + `-ExecutePythonScript`；② `capture_every_frame=False`+手动 capture → 全黑，保持 True；③ 位段属性名不带 b_ 前缀；④ 多捕获共用 RT 会互相覆盖，每机位独立 RT；⑤ 编辑器在脚本结束后只多活 2~3 tick，导出要放 slate post-tick 跨帧做
- **最终构建管线（已全部跑通，2026-10-07）**：try_add_object_to_edit → request_auto_rigging(JointsAndBlendShapes, blocking=True，云服务，Epic 登录态在 Cmd 会话也有效) → request_texture_sources(blocking) → build_meta_human（Cinematic，**必须完整编辑器**，TextureGraph 在 NullRHI 下不能烘焙）→ 产物 93 资产/392MB 在 `/Game/Characters/MetaHumans/MH_MuseumGuide_Built/MH_MuseumGuide/`（BP_MH_MuseumGuide + Face/Body SKM + 烘焙纹理 + Grooms + Clothing）。CanBuild 必须在编辑态内查，顺序：数据加载→绑定→纹理→构建
- **当前状态**：MH_MuseumGuide=Aera 基底+168cm+黑bob，已绑定+构建成品。遗留：①服装=默认内衣（白衬衫+蓝马甲需 Fab/交互式 Creator 下载）②脸型与参考照片非逐像素一致（需 Creator 照片流程，Epic 登录交互式）③定稿后 MH_MuseumGuide_Old 已过时可清理
- 人物精修必须在**交互式**编辑器会话登录 Epic 账号（无人值守报 EOS_InvalidAuth）
- guide-agent 联调基线：`node tools/test-protocol-conformance.js`（18 项）；指令通道 ws://host:PORT/
- 用户已判定 Blender 版数字人（museum_host_realistic.glb）不达标，勿再投入 Blender 打磨
- 文档：`MuseumGuideUE/ue/UE工程编译与联调指南.md`（已同步真实引擎路径与全部验证命令）
