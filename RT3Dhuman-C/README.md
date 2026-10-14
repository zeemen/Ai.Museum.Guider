# RT3Dhuman-C · 展馆 3D 实时交互 AI 数字人

依据《展馆导览数字人产品说明 V2.0》与《展馆 3D 实时交互数字人产品技术说明书 V2.0》开发的 **PoC/云AI 型最小闭环**(部署三配置模型 R8 的第一档),覆盖"听、想、说、演、控"分层解耦全链路。

```
观众语音/触屏 ─→ 会话网关(WS) ─→ 对话编排(意图路由/RAG/安全) ─→ TTS+Viseme
                     │                    │                        │
                  打断仲裁          白名单工具网关            Face Driver(52BS)
                     │                    │                        │
                     └────────── 渲染终端(Three.js 占位形象 + 联动大屏) ←──┘
```

![终端界面](docs/screenshot-ui.jpg)

## 快速启动

```bash
pnpm install
pnpm dev          # 开发模式:边缘服务(:8080) + vite 渲染终端(:5173)
# 浏览器打开 http://localhost:5173 (建议 Chrome,语音识别需要它)
```

生产/一体机模式(单进程):`pnpm build` 后只跑 `pnpm dev:edge`,边缘服务直接托管渲染端,
访问 http://localhost:8080 即可。**Windows 一体机部署**(Kiosk 全屏、开机自启、看门狗自愈)见
[docs/WINDOWS-DEPLOY.md](docs/WINDOWS-DEPLOY.md),脚本在 `scripts/windows/`。

体验流程:点击 **进入交互区** → 博小知迎宾 → 用 **按住说话** 或文字框提问(如"镇馆之宝是什么"/"四羊方尊的故事"/"带孩子怎么逛"/"卫生间在哪")→ 播报中随时点 **打断** 或说"等等"。

可选:`DASHSCOPE_API_KEY=sk-xxx pnpm dev:edge` 启用 Qwen 云端受约束生成(不配置则自动走检索直答降级链,全功能可用)。

```bash
pnpm test         # 71 项测试:意图路由/检索/口型/打断原子性/黄金集回归
pnpm typecheck
curl localhost:8080/api/metrics   # 每轮 T0–T5 延迟瀑布与 answer_mode 分布
```

## 目录结构

| 路径 | 对应说明书 | 内容 |
|---|---|---|
| `packages/protocol` | §9 通信协议(R4) | 统一事件信封、六类标准事件、12 类 Viseme→52BS 映射(R3)、六情绪(R5)、12+2 态状态机枚举 |
| `apps/edge` | §2–§7 边缘服务 | 会话网关、对话编排、检索、TTS/LLM 适配、表演导演、Face Driver、工具网关、指标 |
| `apps/edge/content` | §10 内容层 | 演示馆六层知识:馆/展区/展品/服务/路线/FAQ/人设话术(正式项目由知识工作台供给) |
| `apps/web-client` | §8 渲染终端 | Three.js 占位卡通形象"博小知"、口型/表情/动作四层驱动、联动横屏、字幕、操控台 |

## 关键实现 ↔ 说明书条款对照

| 说明书要求 | 实现位置 |
|---|---|
| 六步在线检索:安全短路→FAQ快道→实体直连→混合检索→受约束生成→输出审核(§5.2) | `orchestrator.ts#startTurn` |
| 打断原子操作:代次失效+flush+取消任务+过渡回倾听(§4.3) | `orchestrator.ts#interrupt` + 客户端 `flush` 处理(本地 <30ms 停声) |
| 三重打断门控:空间/声学/语义("停/等等"partial 即触发;"嗯/啊"不打断)(R6) | `orchestrator.ts#onAsrPartial` / `SHORT_FEEDBACK` |
| generation_id 代次门控,旧数据迟到必弃(§3.1⑤) | `net.ts` invalidatedGens;`envelope.ts` |
| 声卡播放游标=口型/动作消费唯一主时钟(核心架构结论) | `audio.ts#currentPts` → `avatar.ts#setPlayhead`;动作按 anchor_pts 消费 |
| 全流式:首句≤20字、8–24字分句、逐句 TTS/口型/动作下发(§3.1) | `sentenceSplitter.ts` + `orchestrator.ts#speakSentence` |
| THINKING 垫话 L1/L2/L4,禁止发呆>1s(§4.4) | `orchestrator.ts#scheduleFillers` |
| LLM 只输出语义与情绪,永不逐帧控制角色 | `llmAdapter.ts`(<emo> 标签)+ `performanceDirector.ts`(确定性时间线) |
| 词级语义锚点("右侧"提前 120ms 起手)(§7.3) | `performanceDirector.ts#WORD_ANCHORS` |
| 工具白名单+参数校验+ACK 后才播报成功,禁止假执行(§5.3) | `toolGateway.ts` + `handleHumanService` |
| 路线由规则引擎装配,LLM 不生成路线 | `routeEngine.ts` |
| 事实锚定:引用强制/空检索宁可拒答/服务信息结构化取值 | `handleRag`(confidence 门槛)/`matchService` |
| 实体栈指代消解(栈深≤3,失败不猜测) | `orchestrator.ts#entityStack` |
| 延迟瀑布 T0–T5 全程打点(§13) | `metrics.ts` + `/api/metrics` |
| 黄金集行为回归(answer_mode 先于内容被评测)(§14) | `test/golden.test.ts` |
| 降级链:云 LLM→检索直答→哑剧模式(无声仍有字幕/口型/动作) | `handleRag` 降级 + `audio.ts` 哑剧 fallback |

## 终端 UI 设计(参照《UI/UX 线框图 V1.0》ui-kimi-index.html)

视觉体系:浅色博物馆风(墨蓝 `#33424F` / 主蓝 `#2B6C8C` / 强调橙 `#F2994A` / 米灰底),对应线框图 T1–T9 终端屏。五条 UX 原则的落点:

| 原则 | 实现 |
|---|---|
| 界面即状态机 | `ui.ts#StateUi.update`:每个对话状态对应一组 chips/横幅/控制条(待机引导语→倾听示范提问 TOP3→思考"换个问法"出口→播报"随时开口打断我"+停止→送别) |
| 语音为主,触屏冗余 | 按住说话 PTT + 文字输入 + chips 点击,三通道同走 `text.query`/`asr.*`,同一对话引擎 |
| 延迟是 UI 的一部分 | THINKING 态垫话字幕 +"正在查资料…"(不用进度条),L2 起浮出等待出口 chips |
| 隐私可见 | 顶栏"AI 数字人"合规标识常驻 + 底部隐私说明条(不人脸识别/不存影像/AI 生成声明) |
| 字幕句级高亮 | `ui.ts#TurnSubtitle`:已播墨色/当前句蓝色/未播灰色;打断时未播句划线作废——"它记住了被打断的位置" |

其余细节:倾听态 ASR 双态字幕(partial 灰/final 墨)、录音声波动画、断连橙色降级横幅(T8 三要素:发生了什么+还能做什么+何时恢复)、右上角在线状态点、3D 舞台浅色展厅光 + IP 橙围巾记忆点。

渲染保真度基线(高拟真视觉):ACES 电影色调映射、PCF 软阴影(角色落地实体感)、
RoomEnvironment 环境反射、眼睛清漆材质 + 眼神高光。设备较弱时可在 `avatar.ts` 关闭
shadowMap 与 environment 保 60fps。

## 生产化替换点(接口已就位)

本 PoC 的每个"演示级实现"都藏在 Adapter 后面,替换不动协议与编排:

1. **ASR**:现为浏览器识别(客户端上报 `asr.partial/final`)→ 换 FunASR/商用流式 ASR 网关,同名事件不变;
2. **TTS**:`MockTts`(估算 Viseme 时间轴+浏览器发声)→ 实现 `TtsAdapter` 接 CosyVoice/商用流式 TTS,返回真实音频块+音素时间戳,媒体面转二进制帧(§9.3 生产禁 Base64);
3. **口型**:卡通档 Viseme 映射已通;写实档接 Audio2Face-3D 输出同构 FaceFrame(R3),渲染端零改动;
4. **LLM**:`QwenLlm`(DashScope OpenAI 兼容)→ 按 D3 加双模型路由与边缘 Qwen-7B 兜底;
5. **检索**:BM25 字符二元组 → BGE-M3 dense+sparse RRF(Qdrant/PGVector),`Retriever` 接口不变;
6. **渲染端**:协议引擎无关,Unity/UE5 客户端按 §8.1 模块职责实现同一 WS 协议即可替换 Web 端(G2 决策门);
7. **知识**:`content/*.json` → 知识工作台 + PostgreSQL,发布流带审核/灰度/回滚(§10)。

## 已知 PoC 边界

- 浏览器 TTS 音色/音素精度有限,口型为估算时间轴(≤80ms 同步指标需真实 TTS 音素时间戳才可验收);
- PTT(按住说话)替代常开麦阵,规避无硬件 AEC 的自听回声;现场需 §11.2 麦阵+DSP;
- FaceFrame 走控制面 JSON 批量下发,仅限 PoC(§9.3);
- 演示馆知识为虚构样例,正式内容必须走馆方专家审核发布流(G3)。
