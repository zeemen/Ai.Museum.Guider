# 项目进度 · RT3Dhuman-C 展馆 3D 实时交互 AI 数字人

**更新时间:** 2026-07-22
**当前版本:** 0.1.0(PoC/云AI 型最小闭环,可运行)
**需求依据:** 《展馆导览数字人_产品说明_整合版_V2.0.md》+《展馆3D实时交互数字人产品技术说明书_V2.0.md》(三方合流版,R1–R8 裁决为准);UI 参照 `ui-kimi-index.html` 线框图 V1.0

---

## 一、已完成里程碑

### M1 全链路 MVP(听·想·说·演·控 分层解耦)✅

**pnpm monorepo 三包:**

| 包 | 端口 | 内容 |
|---|---|---|
| `packages/protocol` | — | 统一事件信封(session/turn/generation_id/seq/pts/trace,R4)、六类标准事件、6 情绪(R5)、12 类中文 Viseme→52 ARKit BS 映射(R3)、12+2 态状态机 |
| `apps/edge` | :8080 | 会话网关(WS+心跳)、对话编排、检索、TTS/LLM 适配、表演导演、Face Driver、工具网关、指标;生产模式托管渲染端静态资源 |
| `apps/web-client` | :5173(dev) | Three.js 占位卡通形象"博小知"、四层驱动(口型/情感/动作/微动作)、联动横屏、状态化 UI |

**核心机制(说明书硬约束,全部落地):**
- 六步在线检索:敏感词短路 → FAQ 快道(Dice 相似度秒播)→ 实体直连 → BM25 混合检索(字符二元组)→ 受约束生成/检索直答 → 低置信拒答
- 九类意图路由(查询理解无 LLM)+ 实体栈指代消解(栈深≤3)
- 打断原子操作(§4.3):generation_id 代次失效 + flush + AbortController 任务取消;三重门控(空间/声学/语义——"停/等等"partial 即触发,"嗯/啊"不打断)
- 全流式:首句≤20字、8–24字分句、逐句 TTS→Viseme→FaceFrame(30fps 烘焙)→词锚点动作(提前 120ms 起手)
- **声卡播放游标 = 口型/动作消费唯一主时钟**(客户端 audio.ts→avatar.ts)
- THINKING 垫话 L1/L2/L4 调度(禁止发呆>1s)
- 工具白名单 + 参数校验 + ACK 后才播报成功(call_staff 完整回执流,禁止假执行)
- 路线规则引擎(LLM 不生成路线);服务信息结构化取值
- 延迟瀑布 T0–T5 打点 → `/api/metrics` P50/P95/P99
- 降级链:云 LLM → 检索直答 → 哑剧模式(无声仍有字幕/口型/动作)

**Adapter 全部可替换(不动协议):** ASR=浏览器识别(PTT 规避无 AEC 回声) / TTS=MockTts(pinyin-pro 估算 Viseme 时间轴+浏览器发声) / LLM=DashScope Qwen(`DASHSCOPE_API_KEY`,缺省离线链)

**示例内容库(`apps/edge/content/`,演示数据):** 华博文明博物馆——5 展区、7 展品、10 服务点、3 条路线、12 条 FAQ、人设"博小知"(迎宾/送别/垫话/婉拒/打断词/敏感词)

### M2 UI 重设计(参照 ui-kimi-index.html T1–T9)✅

- 浅色博物馆视觉体系:墨蓝 #33424F / 主蓝 #2B6C8C / 强调橙 #F2994A / 米灰底
- 界面即状态机(`ui.ts#StateUi`):待机引导 → 倾听示范提问 TOP3 → 思考"换个问法"出口 → 播报"随时开口打断我"+停止 → 送别;降级态 FAQ 兜底
- 句级高亮字幕(`ui.ts#TurnSubtitle`):已播墨色/当前句蓝色/未播灰色/**打断未播句划线作废**
- ASR 双态字幕(partial 灰/final 墨)、录音声波动画、断连橙色降级横幅(T8 三要素)、AI 标识+隐私底条常驻、在线状态点+时钟
- 角色适配浅色:主蓝外套+橙围巾 IP 记忆点、头身比 1:2.5、全身入画构图、刘海后移露眉毛(情绪表达)

### M3 Windows 平台 + 高拟真渲染 ✅

- **单进程部署**:边缘服务托管 `web-client/dist`(防目录穿越),Kiosk 只需指向 :8080
- `scripts/windows/`:install.cmd / start-all.cmd(启动→健康探测→Kiosk→看门狗) / start-kiosk.cmd(Chrome 无人值守参数) / watchdog.ps1(10s 探测,服务粒度重启)
- `docs/WINDOWS-DEPLOY.md`:环境/竖屏/开机自启/开馆自检 SOP/SLO 验收口径/FAQ/正式配置升级路径
- 高拟真渲染基线:ACES 色调映射、PCF 软阴影(落地实体感)、RoomEnvironment 环境反射、眼睛清漆材质+眼神高光

---

## 二、验证状态

| 项 | 状态 |
|---|---|
| 测试 | **78/78 通过**(protocol 7 + edge 71:意图路由/检索/快道/分句/Viseme/口型烘焙/工具网关/打断原子性/黄金集行为回归) |
| typecheck | 全仓 0 错误(TS strict) |
| 构建 | web-client vite build 通过 |
| WS 冒烟 | 迎宾→FAQ→展品→打断→指代→路线→人工ACK→送别 全旅程通过(scratchpad/smoke.mjs) |
| 浏览器实测 | Playwright:展品卡联动/展区高亮/句级高亮/打断划线/状态 chips/生产模式(:8080)全部通过 |
| 截图存档 | `docs/screenshot-ui.jpg`(讲解态,已配入 README) |
| Windows 实机 | ⚠️ 未做(本机 macOS);脚本按 Windows 语义编写,待一体机首跑验证 |

**本机后台进程(如需重启):** edge=`pnpm dev:edge`(:8080)、vite=`pnpm dev:client`(:5173);日志在 scratchpad/edge.log、vite.log

---

## 三、已知边界(PoC 级,README 有详表)

1. 浏览器 TTS 音色/音素精度有限,口型为估算时间轴(≤80ms 同步验收需真实 TTS 音素时间戳)
2. PTT 按住说话替代常开麦阵(规避无硬件 AEC 自听);现场需 §11.2 麦阵+DSP
3. FaceFrame 走控制面 JSON 批量下发,仅限 PoC(§9.3 生产禁 Base64,需转媒体面二进制)
4. 演示馆知识为虚构样例,正式内容必须走馆方审核发布流(G3)
5. 高拟真终态在 G2 决策门(UE5 MetaHuman 写实档/Unity 卡通档),协议引擎无关可直接替换 Web 端

---

## 四、下一步候选(未开始)

- [ ] **A1–A10 运营后台**(线框图后半部分):知识工作台/剧本库/质检回流/数据看板 → 建议 `apps/admin`,复用 edge REST
- [ ] 真实 TTS 接入(CosyVoice 流式,音频块+音素时间戳,媒体面二进制帧)
- [ ] 真实 ASR 接入(FunASR 流式 gRPC,服务端 VAD/端点)
- [ ] Unity/UE5 原生渲染客户端(同一 WS 协议,G2 门)
- [ ] 黄金集扩容(现 16 条行为回归 → 480 条五分库,G5 发布卡点)
- [ ] Windows 实机冒烟 + 4K 竖屏 60fps 性能验证
- [ ] 边缘本地 LLM 兜底(Qwen-7B,D3 降级链补全)

---

## 五、关键文件速查

| 文件 | 作用 |
|---|---|
| `README.md` | 快速启动 + 实现↔说明书条款对照表 + 生产化替换指南 |
| `docs/WINDOWS-DEPLOY.md` | Windows 一体机部署全流程 |
| `apps/edge/src/orchestrator/orchestrator.ts` | 编排核心(六步检索/打断/垫话/说话管线) |
| `apps/web-client/src/ui.ts` | 状态化 UI + 句级字幕 |
| `apps/web-client/src/avatar.ts` | 3D 形象与四层驱动 |
| `apps/edge/content/*.json` | 六层知识内容(换馆改这里) |
| `apps/edge/test/golden.test.ts` | 黄金集行为回归骨架 |
