# Museum AI Guide

Museum AI Guide is a context-aware, evidence-grounded museum digital guide platform.

## MVP scope
- 1 museum gallery
- 30–50 exhibits
- 1 UE5 MetaHuman guide
- Chinese voice interaction
- Context-aware Q&A
- Evidence-gated answers
- Realtime interruption
- Media/facility tool calls

## Architecture
Core product contracts are frozen under `contracts/` and must be treated as the source of truth.

Services:
- `museum-agent`: supervisor, skills, policy, response planning
- `museum-context`: canonical context, resolver, snapshots
- `museum-knowledge`: entities, retrieval, evidence
- `museum-tool-gateway`: museum tools and device-safe actions
- `museum-realtime`: VAD/ASR/turn-taking/TTS streaming
- `museum-cms`: operations and curator console
- `museum-ue5`: avatar client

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
