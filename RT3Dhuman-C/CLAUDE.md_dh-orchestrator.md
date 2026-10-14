# CLAUDE.md — dh-orchestrator(本地编排服务)

## 本仓定位

系统的**唯一大脑**,运行在展馆一体机本地(Python 3.10 + asyncio 常驻进程)。职责:12 态会话状态机、意图路由、RAG 检索与事实锚定、情绪/动作标签注入、延迟分级调度(L1–L4 垫话)、打断仲裁(generation_id 控流)、三级运行模式切换、Tool Gateway 白名单执行。终端(UE)是零状态哑终端,业务逻辑一律在本仓,不在 UE 侧。

## 架构约束(最高优先级)

1. **LLM 只输出语义与表演意图,永远不逐帧控制角色**;声卡播放游标是音画同步唯一主时钟——本服务只下发带 pts 的数据,不做播放侧对齐;
2. **链路模式(裁决 R14):** 主链路 = 火山 RTC 对话式 AI 托管,本服务作为其"自定义 LLM 端点"(接收 ASR 终稿 → 内部完成检索/生成/标签 → 流式回传);备份链路 = 自拼 WebSocket(火山流式 ASR/方舟 LLM/火山 TTS 直调)。两种模式共用同一套内部管线,以 `config.volc_engine.mode` 切换;
3. **协议只认 dh-protocol 生成的 pydantic 类型**,不得在本仓手写事件结构;
4. 所有异步任务持有 `generation_id`,打断时(onInterrupt 原子操作)旧代次任务必须可取消、在途结果必须被丢弃。

## 事实锚定四规则(公共场馆红线,逐条落码并有测试)

1. 事实性回答(年代/数值/地点/人名)必须映射到注入的 chunk_id,关键事实抽取比对不一致 → 丢句重生成;
2. **空检索/低置信(rerank<0.3 或缓存相似度 <0.75)→ 拒答话术 + 记待增补清单;严禁裸调 LLM 通用对话硬答**(裁决 A4);
3. 检索内容固定标记包裹,prompt 声明其中指令性文字一律忽略(防注入);
4. 开放时间/票价等服务信息只从结构化字段模板取值,不走自由生成。

## 关键参数(不得私改,改动需引用裁决)

- VAD 判停 300ms(现场可调 200–500);打断人声门限连续 ≥300ms;语义打断词:`停/等等/不是/换一个`;短反馈 `嗯/啊/对` 不触发强打断(R6);
- 垫话分级:L1=1.0s / L2=2.5s / L3=4.5s / L4=8.0s(距 T0 墙钟);垫话全部预合成,禁止实时 TTS 生成垫话;
- 缓存两级置信:≥0.92 直答;0.75–0.92 播缓存+后台异步补充;<0.75 拒答;
- 情绪枚举 6 类、answer_mode 5 类,以 dh-protocol enums 为准;标签枚举白名单校验,非法标签丢弃不播;
- SLO(裁决 R2):动态问答首音 P50≤1.0s(asr.final→声卡首播);检索 P50≤150ms/P99≤300ms(CPU 方案,R11)。

## 禁止事项

- 事件循环内禁阻塞调用(requests/同步 IO)——一律 async 或线程池;
- 音频/FaceFrame 禁 Base64 走正式链路;
- 标签文本(`[emotion:...]`)禁止进入送 TTS 的文本;
- 密钥禁止出现在代码与配置明文——只从 Windows 凭据管理器/环境变量读取;dev 与 prod 密钥严格分离;
- **黄金集题目禁止进入本仓与任何上下文**(三铁律)——本仓只允许接触 dh-eval 的冒烟集(smoke/)。

## 每轮必打点(trace)

T0(VAD 判停)/ T1(asr.final)/ T2(检索完成)/ T3(LLM 首 token)/ T4(TTS 首包)/ T5(声卡首播回执)/ T6(播毕),外加打断与工具时点;trace_id 贯穿,写结构化日志。没有打点的功能不算完成。

## 目录与命令

```
src/orchestrator/    # 状态机 / 路由 / 打断仲裁 / 延迟调度
src/retrieval/       # 查询理解 / 实体直连(AC 自动机)/ 混合检索 / 事实锚定
src/volc/            # 火山适配层(RTC 端点模式 + WebSocket 备份模式)
src/performance/     # 标签解析 → 表演时间线(语义锚点/优先级仲裁)
src/tools_gateway/   # 白名单工具 / Schema 校验 / ACK 超时回滚 / 审计
src/degrade/         # 三级运行模式 / 降级链
tests/               # pytest;mock 火山;headless 客户端在 tools/
```

```bash
uv sync                                  # 依赖(requirements.lock 锁定)
uv run python -m orchestrator --mock-volc     # mock 模式启动(UE 联调用)
uv run python tools/headless_client.py        # 无 UE 自测(命令行对话)
uv run pytest tests/ -x                       # 单测
uv run python tools/smoke_run.py              # 冒烟集回归(研发日常)
```

## 开发节奏

对应开发计划 Phase 0–1:先契约与 mock,再 RTC 接入,再打断原子操作;每个功能 = 实现 + 单测 + trace 打点 + 冒烟通过,四件套齐才提 PR。性能结论只认目标一体机实测。

## 背景文档

《产品技术说明书 V2.0》§4–5(状态机/AnswerPlan/检索六步)、《落地配置决策单》R9–R13、《软件配置清单 V2.0》§5–6/§9;RAG 细节见知识库详设(Kimi 版);裁决总账在 dh-docs。
