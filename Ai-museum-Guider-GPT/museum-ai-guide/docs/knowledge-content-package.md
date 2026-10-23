# 内容包与 12 维度（P0-1）

2026-10-22。对应 `28.导览讲解实用化基线 V1.0` §4 **P0-1**：把 `facts` 从 5 个属性谓词
扩到 12 个讲解维度，并让「真实馆藏内容包 → 知识库」成为一条可复跑、可校验的路径。

## 分层：内容层与证据层不是一回事

| 层 | 存什么 | 本批状态 |
|---|---|---|
| **内容层** `knowledge_exhibit.payload.facts` | 馆方给的展品事实（12 维度），带 `source_ids` 指向来源 | ✅ 本批扩展 |
| **证据层** `knowledge_assertion` | 逐句 `quote` + `chunk_id` + 谓词，供 `claim.verify` 句级回查 | ⏸ 谓词仍 5 个，见「已知缺口」 |

内容层回答「这件展品有哪些可讲的事」；证据层回答「这句话能不能证明」。
两者不能互相替代：**没有 quote 就做不出断言**，而没有内容就无从生成。

## 12 维度口径（对齐 `12` 号 Golden Set NQ-01~12）

| # | 维度 | 谓词 | 内容包键 | NQ |
|---|---|---|---|---|
| 1 | 品类 | `category` | `category` | NQ-01 |
| 2 | 年代 | `period` | `period` | NQ-02 |
| 3 | 体量 | `size` | `size` 或 `*_cm` / `*_mm` / `*_m` / `*_kg` / `*_g` | NQ-03 |
| 4 | 材质 | `material` | `material` | NQ-04 |
| 5 | 工艺 | `technique` | `technique` | NQ-04 |
| 6 | 用途 | `function` | `function` / `use` | NQ-05 |
| 7 | 来源·出土 | `provenance` | `provenance` / `discovery_location` | NQ-06 |
| 8 | 纹饰 | `decoration` | `decoration` / `ornament` | NQ-07 |
| 9 | 历史背景 | `background` | `background` / `history`，或非空 `context[]` | NQ-08 |
| 10 | 同类关系 | `relation` | `relation` / `comparison` | NQ-09 |
| 11 | 学术争议 | `controversy` | `controversy` / `debate` | NQ-10、NQ-11 |
| 12 | 综合概述 | `overview` | `overview` / `summary` | NQ-12 |

覆盖率的用途是**暴露内容缺口**，不是给内容打分。它不补默认值：
缺就是缺，报在 `missing` 里。

## 用法

```sh
cd Ai-museum-Guider-GPT/museum-ai-guide
PYTHONPATH=services/museum-knowledge .venv/bin/python -m museum_knowledge.content_package \
  --package "../../导览讲解基线/content/exhibits.json" \
  --museum-id "中国国家博物馆=chnmuseum" --museum-id "故宫博物院=ggmuseum" \
  --out /tmp/content-bundle.json
```

本机实测输出（真实内容包，3 件馆藏）：

```json
{"ok": true, "sources": 6, "exhibits": 3,
 "coverage": [
   {"entity_id": "houmuwu-ding",        "dimensions": "9/12", "missing": ["同类关系","学术争议","综合概述"]},
   {"entity_id": "drumming-storyteller","dimensions": "8/12", "missing": ["纹饰","同类关系","学术争议","综合概述"]},
   {"entity_id": "ru-ware-brush-washer","dimensions": "8/12", "missing": ["用途","同类关系","学术争议","综合概述"]}],
 "internal_identifiers": ["houmuwu-ding","drumming-storyteller","ru-ware-brush-washer"]}
```

产出是标准 `bundle`（`contracts/knowledge/bundle.schema.json`），可直接
`bundle.import` 入库；同一内容包重复导入幂等（`inserted: 0`）。

## 不补造事实：三条硬规则

1. **缺字段即报错**，不填默认值：`content_package_missing_period` /
   `missing_material` / `missing_sources` / `missing_name` / `missing_description`。
2. **未知字段即报错**（`content_package_unknown_field:<键>`），避免拼错被静默丢弃。
3. **馆藏号不臆造**：内容包没给 `inventory_number` 时使用显式内部占位键
   `internal.<entity_id>`，并在 `internal_identifiers` 中回报。该键**不得对外展示、
   不得写入正式资料、不得当作馆藏号**；取得馆方编号后应在内容包中显式填写。

来源记录固定为 `A2`（`05` §7「馆方正式审定 / 正式网站内容」）、`review_status: draft`、
`rights` 写明「商用前须取得馆方书面授权」。**导入不等于审核通过**。

## 已知缺口（下一步，不在本批）

1. **证据层谓词仍是 5 个**（`material/period/color/function/discovery_location`），
   `knowledge_assertion` 上还有同名 `CheckConstraint`。扩到 12 维需要
   `migrations/v0003` 重建约束 + `config/explanation-policy.json` 补 labels/keywords，
   且必须先有**逐句 quote**（内容包目前只有整段事实，没有原文切片），
   因此排在文档摄取（P0-4）之后，避免造出无 quote 的空断言。
2. **内容本身缺三类**：`同类关系` / `学术争议` / `综合概述` 三件展品全缺，
   需馆方资料或策展补充；这不是代码问题。
3. 覆盖率只算「有没有」，不算「是否写对」——后者属于 M1 事实准确率的人评与题集。

## 与既有文档的关系

- `28` §4 P0-1 的验收「1 件真实展品全维度入库」：本批达成「入库 + 维度可量」，
  **全维度尚差 3 类内容**，如实标记，不宣称达标；
- `05` §7 权威分级、`12` NQ-01~12 是本文口径来源；
- `18`/`19` 门槛零变更：讲解内容优先不等于降低自然度与整场标准。
