# Museum AI Guide

Museum AI Guide is a context-aware, evidence-grounded museum digital guide platform.

## MVP scope
- 1 museum gallery
- 30–50 exhibits
- 1 **AIGC virtual guide**（**2D 实时视频形象 + 口型引擎**；非真人录像、非 UE5 MetaHuman）
- Chinese voice interaction
- Context-aware Q&A
- Evidence-gated answers
- Realtime interruption
- Media/facility tool calls

## Architecture

> ⚠️ **本仓是并行实现之一，不是全项目路线与契约口径的来源。**
>
> - **产品路线**以 `01.展馆AI导览员_产品与技术方案_V3.2.md` 为准：主力形象 = **2D 实时视频 + AIGC 虚拟形象**，
>   UE5 MetaHuman 降为旗舰定制 SKU（`10 开发路线与周期任务总表 V3.0` **裁决 17 / R1**）。
> - **跨进程契约**以 `museum-realtime/contracts/`（**A 区**，7 份）为准 —— 协议文档 `04`/`06` 附录 A 收录的也是 A 区。
>   本目录 `contracts/`（**B 区**，30 份）是本实现的**服务间契约，待收敛、不作对外口径**（同表 **裁决 36**）。
>   两区边界、同名契约冲突判定与收敛待办见 **[`contracts/README.md`](contracts/README.md)**。
>
> 本实现内部的服务间契约冻结在 `contracts/` 下；修改须保持向后兼容。

Services:
- `museum-agent`: supervisor, skills, policy, response planning
- `museum-context`: canonical context, resolver, snapshots
- `museum-knowledge`: entities, retrieval, evidence
- `museum-tool-gateway`: museum tools and device-safe actions
- `museum-realtime`: VAD/ASR/turn-taking/TTS streaming
- `museum-cms`: operations and curator console
- `museum-ue5`: avatar client —— **历史命名**：代码现状是 UE5 事件客户端插件骨架；按现路线，该位应由
  **2D 实时视频播放器**承担（**同一 Event / Contract 边界，协议层零改动**）

## 路线对齐说明（2026-10-15）

本仓自 AC-007 起按「**UE5 MetaHuman avatar**」撰写，而**形象路线已于 2026-10-13 变更**为
「**2D 实时视频 + AIGC 虚拟形象 + 口型引擎**」，UE5 MetaHuman 降为旗舰定制 SKU（裁决 17）。

因此本仓 `README.md` / `CHANGELOG.md` / `docs/**` 中仍出现的「UE5 播放器」「UE5/MetaHuman 验收」
「UE5 动画 / 视线骨骼」等表述，**一律读作「Avatar 客户端接入验收」** ——
即**事件与契约边界不变**，只是**播放端实现**由 UE5 换成 2D 播放器。这些条目的**待办属性仍然有效**，
不需要逐条重写；新写的文档请直接使用「Avatar 客户端 / 2D 播放器」口径。

## 2026-10-21 产品目标复核

最新状态以[产品目标与实现对照审查](docs/product-alignment-review-2026-10-21.md)为准：模块联调不等于 RC1；重点缺口为口型/正式素材、自然语音与完整导览/设备主链路。当前测试结果及待验收范围见审查记录。

## Quick start
```bash
cp .env.example .env
docker compose -f infra/docker-compose.dev.yml up --build
```

## Development rule
Every change must preserve the contracts under `contracts/` unless an architecture decision explicitly approves a versioned contract change.

## Conversation Core development slice

AC-007～AC-020 now has a local WebSocket runtime, streaming Mock ASR/TTS,
cancellation, playback acknowledgements, metrics, regression tests, and a UE5
plugin skeleton. See [implementation and acceptance record](docs/AC-007-020.md)
for startup commands and the remaining real voice/UE5 validation.

## Knowledge Foundation

AC-021～AC-030 adds the knowledge database, validated CRUD/import tools,
PDF/DOCX source ingestion, alias/term registry, Knowledge Packs, hotwords and a
RAGFlow retrieval adapter. Run `.venv/bin/python scripts/knowledge_demo.py` for
an isolated demo with 30 synthetic exhibits. See [acceptance and API guide](docs/AC-021-030.md).

## Retrieval and Evidence

AC-031～AC-040 adds entity-scoped retrieval, embedding/reranking adapter seams,
curated assertion provenance, a five-state Evidence Gate and Answer Plan contracts.
Run `.venv/bin/python scripts/run_evidence_golden.py` for 200 synthetic rule cases.
Upgrade the knowledge database with `museum_knowledge.migrate up` before starting
the updated API. See [implementation and acceptance](docs/AC-031-040.md).

## Context Core

AC-041～AC-050 adds the canonical Context Resolver, Redis snapshots, terminal/gallery
binding, eight-turn conversation history, reference resolution and replay.
Run `.venv/bin/python scripts/context_demo.py` for a synthetic scenario across
Knowledge/Context HTTP routes. See [context API and acceptance](docs/AC-041-050.md).

## AC-051～AC-060

Agent V0.1、六个Skill和Response Orchestrator已实现，详见[实现及验收边界](docs/AC-051-060.md)。
支持输入快照指代与逐事实证据门控；设施与媒体通过独立授权业务工具。
真实媒体设备与跨服务session自动绑定仍需接入层配置。

## AC-061～AC-070

解释编译已接入Agent：从核实事实生成短句，支持相关性门控、完整事实时长控制、前提纠正与明确话题纠正。
详见[实现与验收边界](docs/AC-061-070.md)及[合成解释回归](docs/evaluation/explanation-regression-report.json)。
原因证据模型和人工自然度验收仍待完成；下一批按AC-071～AC-080继续。

## AC-071～AC-080

Interaction Director已接入Agent API，新增动作/视线时间线、语音与暂停设置、IPA字典、字幕分页和方向一致性检查。
接口现在返回独立的`data`与`interaction`对象，详见[协议与验收边界](docs/AC-071-080.md)。
UE5播放器与真实TTS尚待接入；下一批AC-081～AC-090。

## AC-081～AC-090

版本化展厅目录、POI/路线、媒体许可与HTTP显示适配器、展品对比和目录推荐已实现。
新数据库须显式初始化和发布；实体屏幕仍待接入，详见[运行及验收边界](docs/AC-081-090.md)。
下一批AC-091～AC-100。

## AC-091～AC-100

新增受限 UX 事件契约、阶段延迟/慢轮次分析、纠正与误切复核统计、多轮深度、播放动作频率评估、
主动交互冷却守卫及离线 HTML 看板。Agent API 可显式装配成功响应计时；默认不采集。
运行与指标口径见[评估工具说明](docs/AC-091-100.md)，示例为合成数据；下一批 AC-101～AC-110。

## AC-101～AC-110

运营控制台 V0.1 已提供知识编辑、来源上传与审核、问题/缺口队列、体验指标、只读回放、设备心跳和版本清单。
`make regression` 运行全量软件检查及回环 HTTP 集成，详见[运行与验收说明](docs/AC-101-110.md)。
默认仅本地监听，不采集游客原句；下一批 AC-111～AC-120 为发布与部署工具。

## AC-111～AC-120

新增 CI 发布候选配置、Linux 单机 Compose、源码包校验安装/回退、健康探针、受限 watchdog、
备份恢复与默认 72 小时 HTTP 长测脚本，详见[发布工具说明](docs/AC-111-120.md)。
本地发布/SQLite 恢复/短测与 Compose 解析已验证；真实部署及现场验收按[试点清单](docs/pilot-deployment-checklist.md)执行。

## 隔离存储实测补充（2026-10-15）

新增原生 PostgreSQL/Redis 临时实例回归入口，补跑外部存储测试并演练 PostgreSQL 目录 CAS、备份恢复与审核撤销。
复现方式与实际范围见[隔离存储验收](docs/native-storage-acceptance.md)；不使用已有应用数据库，也不代表生产或 Linux 容器验收。

## 单点位纵向验证入口（2026-10-21）

正式Agent可通过`AGENT_ENABLE_CANONICAL=1`启用A契约入口；`python -m museum_agent.session`经Resolver创建会话/选择展品，无需借用测试启动夹具。运行步骤、权限边界及真实素材/腾讯云依赖见[纵向验证指南](docs/pilot-vertical-slice.md)。
