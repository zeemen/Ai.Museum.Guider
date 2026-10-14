# 数字人展馆导览 - 知识库与 RAG 架构详细设计 v1.0

| 文档版本 | v1.0 |
|---|---|
| 文档状态 | 技术评审 + 实施指导 |
| 编写日期 | 2026-07-21 |
| 配套文档 | 技术选型表 v1.0、PRD+MRD v1.0、解决方案 v1.0 |
| 适用范围 | 数字人展馆导览产品 V1.0 知识库系统设计与实施 |

---

## 第一部分：概述

### 1.1 业务挑战

数字人展馆导览产品的核心是"**让 AI 准确回答关于展品的问题**"，这比通用对话机器人更具挑战性：

| 挑战 | 具体表现 |
|---|---|
| **内容专业** | 文物/历史/科学知识需要高度准确，不能"大概对" |
| **多模态** | 文字、表格、图片、视频、3D 展品都要能接入 |
| **实时性** | 临时展览、活动信息要快速更新 |
| **多语种** | 中英双语无缝切换 |
| **角色化** | 不同形象（小博/李白/爱因斯坦）回答风格不同 |
| **幻觉问题** | 不能让 AI 编造展品信息 |
| **冷启动** | 新展馆零数据时如何快速上线 |
| **运营友好** | 非技术人员也能维护知识库 |

### 1.2 设计目标

```
┌────────────────────────────────────────┐
│ 准确率 ≥ 95%（Top1 答案）                  │
│ 召回率 ≥ 98% （相关文档不漏）                │
│ 响应延迟 < 800ms（检索）< 2s（端到端）        │
│ 冷启动 < 1 周（最小化知识库）                │
│ 知识更新 < 5min（一条新问答）                 │
│ 运营友好：非技术人员 1 小时上手                │
└────────────────────────────────────────┘
```

### 1.3 核心设计原则

| 原则 | 权重 | 说明 |
|---|---|---|
| **准确优先** | 30% | 宁可拒答也不能错答 |
| **可解释** | 25% | 每个答案都能溯源到原文 |
| **可运营** | 20% | 运营人员能管理 |
| **高性能** | 15% | 端到端 < 2s |
| **可扩展** | 10% | 支持 V2.0 多模态/多语种 |

---

## 第二部分：总体架构

### 2.1 5 层架构

```
┌──────────────────────────────────────────────────────────┐
│ L1 接入层 (Ingestion)                                      │
│ 文档上传 / API 接入 / 网页爬取 / 音视频转写 / 运营编辑       │
│  ↓                                                       │
│ L2 处理层 (Processing)                                    │
│ OCR / 解析 / 清洗 / 切片 / 元数据 / Embedding             │
│  ↓                                                       │
│ L3 存储层 (Storage)                                       │
│ 向量库 (Milvus) / 关系库 (PG) / 缓存 (Redis) / 对象存储   │
│  ↓                                                       │
│ L4 检索层 (Retrieval)                                     │
│ 多路召回 / 重排序 / 过滤 / 上下文融合 / Prompt 构造         │
│  ↓                                                       │
│ L5 生成层 (Generation)                                    │
│ LLM 推理 / 流式输出 / 角色化 / 安全过滤 / 答案溯源           │
└──────────────────────────────────────────────────────────┘
```

### 2.2 数据流

```
[展品资料]        [网络资源]        [运营编辑]        [用户反馈]
     ↓                ↓                ↓                ↓
  ┌──────────────────────────────────────────────────────┐
  │              数据采集层（多源接入）                      │
  └──────────────────────────┬───────────────────────────┘
                             ↓
  ┌──────────────────────────────────────────────────────┐
  │  OCR 解析 │ 文本提取 │ 表格识别 │ 图片理解 │ 音频转写  │
  └──────────────────────────┬───────────────────────────┘
                             ↓
  ┌──────────────────────────────────────────────────────┐
  │ 切片 │ 元数据 │ 清洗 │ Embedding │ 质量评分             │
  └──────────────────────────┬───────────────────────────┘
                             ↓
  ┌──────────────────────────────────────────────────────┐
  │     向量库 (Milvus)  │  关系库 (PG)  │  缓存 (Redis)   │
  └──────────────────────────┬───────────────────────────┘
                             ↑
                             │
  ┌──────────────────────────┴───────────────────────────┐
  │  用户问题 → Query 改写 → Embedding → 多路召回          │
  │           → Rerank → 过滤 → Prompt 构造               │
  └──────────────────────────┬───────────────────────────┘
                             ↓
  ┌──────────────────────────────────────────────────────┐
  │  LLM 推理 (Qwen2.5) → 流式输出 → 安全过滤 → 答案生成  │
  └──────────────────────────────────────────────────────┘
```

### 2.3 关键路径

**单次问答时延预算**：

| 阶段 | 时间预算 | 实际目标 |
|---|---|---|
| Query 改写 | 50ms | 30ms |
| Embedding | 100ms | 80ms |
| 向量召回 | 150ms | 100ms |
| 关键词召回 | 100ms | 60ms |
| Rerank | 200ms | 150ms |
| 过滤/合并 | 50ms | 30ms |
| Prompt 构造 | 50ms | 30ms |
| LLM 首 token | 500ms | 400ms |
| LLM 完整生成 | 800ms | 600ms |
| **合计** | **< 2.0s** | **< 1.5s** |

---

## 第三部分：数据采集层

### 3.1 多源数据接入

#### 数据源分类

| 数据源 | 类型 | 采集方式 | 更新频率 |
|---|---|---|---|
| **展品资料** | Word/PDF/图片/音视频 | 文件上传 | 一次性 + 增量 |
| **展馆官网** | HTML | 爬虫 | 每周 |
| **百科资料** | API | 调取维基/百度百科 | 一次性 |
| **专家讲解** | 音视频 | ASR 转写 | 一次性 |
| **互动问答** | 用户记录 | 运营整理 | 每日 |
| **运营编辑** | 结构化数据 | Web 后台 | 实时 |
| **第三方数据** | 学术/政策 | API/文件 | 月度 |

#### 接入接口设计

```python
# 文档接入统一接口
class DocumentIngestion:
    def upload(self, file: BinaryIO, metadata: dict) -> str:
        """上传文档，返回 doc_id"""
        
    def import_from_url(self, urls: List[str]) -> List[str]:
        """从 URL 批量导入"""
        
    def import_from_api(self, api_config: dict) -> List[str]:
        """从 API 导入"""
        
    def batch_import(self, items: List[dict]) -> BatchResult:
        """批量导入，异步处理"""
```

#### 数据预处理流程

```
原始文件
  ↓
1. 文件类型检测（PDF/DOCX/图片/音视频）
  ↓
2. MIME 类型校验
  ↓
3. 文件大小限制（≤ 100MB）
  ↓
4. 病毒扫描
  ↓
5. 重复检测（hash 比对）
  ↓
6. 入队异步处理（Kafka）
  ↓
7. 状态返回：pending / processing / done / failed
```

### 3.2 OCR 与文档解析

#### 多模态文档处理

| 类型 | 处理方案 | 工具 |
|---|---|---|
| **PDF 文本型** | 直接抽取 | pdfplumber / PyPDF2 |
| **PDF 扫描型** | OCR | PaddleOCR / Tesseract |
| **Word** | 解析 | python-docx |
| **PPT** | 解析 | python-pptx |
| **图片** | OCR + 视觉理解 | PaddleOCR + LLaVA |
| **表格** | 结构化识别 | PaddleOCR Table |
| **公式** | LaTeX 识别 | Pix2Tex |
| **音频** | ASR 转写 | 阿里通义 ASR |
| **视频** | 抽帧 + OCR + ASR | FFmpeg + 多模型 |
| **网页** | 抓取 + 解析 | Playwright + Readability |

#### 文档解析 Pipeline

```python
class DocumentParser:
    def parse(self, file_path: str) -> ParsedDocument:
        # 1. 文档类型识别
        doc_type = self.detect_type(file_path)
        
        # 2. 多模态解析
        if doc_type == 'pdf_text':
            content = self.parse_pdf_text(file_path)
        elif doc_type == 'pdf_scan':
            content = self.parse_pdf_with_ocr(file_path)
        elif doc_type == 'image':
            content = self.parse_image(file_path)
        elif doc_type == 'audio':
            content = self.parse_audio(file_path)
        # ...
        
        # 3. 结构化提取
        structured = self.extract_structure(content)
        # - 标题层级
        # - 段落
        # - 表格
        # - 图片描述
        # - 引用关系
        
        return structured
```

#### 解析质量保障

| 维度 | 措施 |
|---|---|
| **OCR 准确率** | PaddleOCR + 人工抽样校验 |
| **版面理解** | LayoutLMv3 处理复杂版面 |
| **公式/符号** | 专门模型识别 |
| **多语言** | 中英双语模型 |
| **质量评分** | 解析后自动评分，< 0.8 走人工 |

### 3.3 数据清洗

#### 清洗规则

```python
class DataCleaner:
    def clean(self, content: str) -> str:
        # 1. 去除无关内容
        content = self.remove_ads(content)        # 广告
        content = self.remove_boilerplate(content) # 页眉页脚
        content = self.remove_navigation(content)  # 导航
        
        # 2. 标准化
        content = self.normalize_unicode(content)
        content = self.normalize_whitespace(content)
        content = self.fix_punctuation(content)
        
        # 3. 实体识别与标注
        entities = self.extract_entities(content)
        # - 文物名（青铜方鼎）
        # - 年代（商代晚期）
        # - 人物（李白）
        # - 地点（河南安阳）
        # - 数字（公元前 1300 年）
        
        # 4. 质量评分
        quality = self.score_quality(content)
        
        return content, entities, quality
```

#### 质量评分维度

| 维度 | 权重 | 说明 |
|---|---|---|
| 内容长度 | 20% | 字符数 100-2000 最佳 |
| 信息密度 | 30% | 实体数/总字数 |
| 可读性 | 20% | 句长、词汇难度 |
| 重复度 | 15% | 与已有文档的相似度 |
| 主题相关 | 15% | 与展馆主题相关度 |

**阈值**：质量分 < 0.6 不入索引，< 0.8 进入待审核区。

---

## 第四部分：文档处理层

### 4.1 切片策略（核心）

#### 切片方法对比

| 方法 | 优点 | 缺点 | 适用 |
|---|---|---|---|
| **固定长度** | 简单 | 切断语义 | 不推荐 |
| **按段落** | 保留语义 | 长度不一 | 通用 |
| **按句子** | 精细 | 失去上下文 | 短答案 |
| **滑动窗口** | 保留上下文 | 冗余 | 长文本 |
| **语义切片** ⭐ | 最佳 | 实现复杂 | 展馆推荐 |
| **层次切片** | 多粒度 | 存储大 | 高级 |

#### 推荐的"层次 + 语义"切片

```python
class SemanticChunker:
    """语义感知切片器"""
    
    def chunk(self, document: Document) -> List[Chunk]:
        # 第一层：结构感知
        # 识别标题层级（H1/H2/H3）
        sections = self.split_by_structure(document)
        
        # 第二层：语义切分
        chunks = []
        for section in sections:
            # 按段落 + 句子边界
            sub_chunks = self.split_by_semantic(
                section, 
                target_size=512,    # token 数
                overlap=64          # 重叠 token
            )
            chunks.extend(sub_chunks)
        
        # 第三层：上下文增强
        for i, chunk in enumerate(chunks):
            # 添加前文摘要
            if i > 0:
                chunk.context_before = self.summarize(chunks[i-1])
            # 添加后文预告
            if i < len(chunks) - 1:
                chunk.context_after = self.summarize(chunks[i+1])
            # 添加标题层级
            chunk.titles = self.get_titles(chunk)
        
        return chunks
```

#### 切片参数配置

| 参数 | 默认值 | 说明 |
|---|---|---|
| **chunk_size** | 512 tokens | 单个切片大小 |
| **chunk_overlap** | 64 tokens | 切片重叠 |
| **min_chunk_size** | 50 tokens | 最小切片 |
| **max_chunk_size** | 1024 tokens | 最大切片 |
| **separator** | 中文句号+换行 | 切分优先级 |

#### 展馆场景切片策略

```yaml
# 博物馆展品知识专用切片策略
exhibit_chunks:
  - type: "展品概要"
    size: 256
    fields: [展品名, 年代, 材质, 用途]
  - type: "历史背景"
    size: 512
    fields: [朝代, 历史事件, 文化意义]
  - type: "艺术价值"
    size: 512
    fields: [工艺, 风格, 艺术影响]
  - type: "相关展品"
    size: 256
    fields: [关联文物, 对比展品]
  - type: "参观须知"
    size: 256
    fields: [位置, 注意事项, 互动方式]
```

### 4.2 元数据体系

#### 切片元数据 Schema

```json
{
  "chunk_id": "ch_001",
  "doc_id": "doc_001",
  "doc_type": "exhibit",
  "exhibit_id": "A-1023",
  "exhibit_name": "青铜方鼎",
  "category": "青铜器",
  "era": "商代晚期",
  "location": "二楼 3 号厅",
  "chapter": "商周青铜",
  "section": "礼器",
  "subsection": "鼎",
  "language": "zh-CN",
  "tags": ["国宝", "礼器", "祭祀"],
  "entities": {
    "person": ["商王"],
    "place": ["河南安阳", "殷墟"],
    "time": ["公元前 1300 年"],
    "object": ["青铜方鼎", "饕餮纹"]
  },
  "quality_score": 0.92,
  "source_url": "https://museum.com/collection/1023",
  "updated_at": "2026-07-15"
}
```

#### 元数据用途

| 用途 | 使用方式 |
|---|---|
| **精确过滤** | 按朝代/位置/类别过滤 |
| **权限控制** | 内部资料/公开资料分级 |
| **多语种** | 标记 zh-CN / en-US |
| **时效性** | 临时展览有起止时间 |
| **A/B 测试** | 标记切片版本 |
| **答案溯源** | 答案中显示来源元数据 |

### 4.3 Embedding 模型

#### 模型选型

| 模型 | 维度 | 中文 | 速度 | 成本 | 推荐 |
|---|---|---|---|---|---|
| **BGE-M3** | 1024 | 优秀 | 中 | 中 | ✅ 主选 |
| BGE-Large-zh | 1024 | 优秀 | 中 | 中 | 备选 |
| M3E-Large | 1024 | 优秀 | 快 | 低 | 备选 |
| OpenAI text-embedding-3-large | 3072 | 良 | 快 | 高 | 不推荐（合规） |
| Moka-E5 | 1024 | 良 | 快 | 低 | 备选 |

**主选：BGE-M3（智源）**
- 多语言支持（中/英/日/韩）
- 中文效果业界领先
- 支持稠密/稀疏/多向量检索
- 开源可商用

#### Embedding 优化

```python
class EmbeddingService:
    def embed_query(self, text: str) -> List[float]:
        # 1. 预处理
        text = self.preprocess(text)
        # 中文分词、英文小写、去除停用词
        
        # 2. Query 改写（关键！）
        # 增加展品/朝代/类别等关键词
        enriched = self.enrich_query(text)
        # 例："这个鼎" → "这个 鼎 青铜器 商代 礼器"
        
        # 3. Embedding
        vector = self.model.encode(enriched)
        
        # 4. 归一化
        vector = self.normalize(vector)
        
        return vector
    
    def enrich_query(self, query: str) -> str:
        """Query 增强：识别实体并扩展关键词"""
        entities = self.extract_entities(query)
        # 展品名 / 朝代 / 类别 / 材质 / 地点
        enriched = query + " " + " ".join(entities)
        return enriched
```

#### Embedding 性能优化

| 优化 | 效果 |
|---|---|
| **GPU 推理** | 提速 10x |
| **批处理** | 提速 5x |
| **缓存** | 重复 query 0ms |
| **量化** (FP16) | 提速 2x，精度损失 < 1% |
| **M3 混合检索** | 单一模型支持稠密+稀疏 |

---

## 第五部分：存储层

### 5.1 向量数据库（Milvus）

#### Milvus 部署架构

```
┌────────────────────────────────────────┐
│  Milvus Cluster (3 节点)                │
│  ┌──────────┐  ┌──────────┐  ┌──────┐│
│  │ Query    │  │ Query    │  │Query ││
│  │ Node 1   │  │ Node 2   │  │Node 3││
│  └────┬─────┘  └────┬─────┘  └──┬───┘│
│       └──────────────┴──────────┘    │
│  ┌──────────┐  ┌──────────┐  ┌──────┐│
│  │ Index    │  │ Index    │  │Index ││
│  │ Node 1   │  │ Node 2   │  │Node 3││
│  └────┬─────┘  └────┬─────┘  └──┬───┘│
│       └──────────────┴──────────┘    │
│  ┌──────────┐  ┌──────────┐  ┌──────┐│
│  │ Data     │  │ Data     │  │Data  ││
│  │ Node 1   │  │ Node 2   │  │Node 3││
│  └──────────┘  └──────────┘  └──────┘│
└────────────────────────────────────────┘
```

#### Collection 设计

```python
# 展品知识 Collection
collection_schema = {
    "name": "exhibit_knowledge",
    "fields": [
        {"name": "id", "type": "int64", "is_primary": True},
        {"name": "chunk_id", "type": "varchar", "max_length": 64},
        {"name": "vector", "type": "float_vector", "dim": 1024},
        {"name": "sparse_vector", "type": "sparse_float_vector"},  # BM25
        {"name": "text", "type": "varchar", "max_length": 4096},
        {"name": "exhibit_id", "type": "varchar", "max_length": 64},
        {"name": "exhibit_name", "type": "varchar", "max_length": 256},
        {"name": "category", "type": "varchar", "max_length": 64},
        {"name": "era", "type": "varchar", "max_length": 64},
        {"name": "location", "type": "varchar", "max_length": 128},
        {"name": "language", "type": "varchar", "max_length": 8},
        {"name": "quality_score", "type": "float"},
        {"name": "tags", "type": "array", "element_type": "varchar"},
        {"name": "updated_at", "type": "int64"},
    ],
    "indexes": [
        {"field": "vector", "type": "HNSW", "metric": "COSINE", 
         "params": {"M": 16, "efConstruction": 200}},
        {"field": "sparse_vector", "type": "SPARSE_INVERTED_INDEX", 
         "metric": "BM25"},
        {"field": "exhibit_id", "type": "INVERTED"},
        {"field": "category", "type": "INVERTED"},
        {"field": "era", "type": "INVERTED"},
        {"field": "language", "type": "INVERTED"},
    ]
}
```

#### 索引策略

| 字段 | 索引类型 | 用途 |
|---|---|---|
| vector | HNSW | 向量相似度检索 |
| sparse_vector | SPARSE_INVERTED | BM25 关键词检索 |
| exhibit_id | INVERTED | 精确过滤 |
| category | INVERTED | 分类过滤 |
| era | INVERTED | 朝代过滤 |
| language | INVERTED | 多语种过滤 |
| updated_at | SORTED | 时效性排序 |

#### 多租户隔离

```python
# 通过 partition_key 实现多租户
partition_key = "tenant_id"

# 每个展馆一个 partition
# - 数据隔离
# - 性能隔离
# - 删除便利（展馆下线时直接 drop partition）
```

### 5.2 关系数据库

#### PostgreSQL 表设计

```sql
-- 知识库表
CREATE TABLE knowledge_base (
    id BIGSERIAL PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL,
    name VARCHAR(256) NOT NULL,
    description TEXT,
    type VARCHAR(32) NOT NULL,  -- exhibit/event/general
    language VARCHAR(8) DEFAULT 'zh-CN',
    doc_count INT DEFAULT 0,
    chunk_count INT DEFAULT 0,
    version INT DEFAULT 1,
    status VARCHAR(16) DEFAULT 'active',
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

-- 文档表
CREATE TABLE document (
    id BIGSERIAL PRIMARY KEY,
    kb_id BIGINT REFERENCES knowledge_base(id),
    tenant_id VARCHAR(64) NOT NULL,
    title VARCHAR(512),
    file_type VARCHAR(32),  -- pdf/docx/image/audio
    file_size BIGINT,
    file_url VARCHAR(512),
    parse_status VARCHAR(16) DEFAULT 'pending',
    quality_score FLOAT,
    chunk_count INT DEFAULT 0,
    metadata JSONB,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

-- 切片表（用于追溯和展示）
CREATE TABLE chunk (
    id BIGSERIAL PRIMARY KEY,
    doc_id BIGINT REFERENCES document(id),
    chunk_id VARCHAR(64) UNIQUE NOT NULL,
    text TEXT NOT NULL,
    exhibit_id VARCHAR(64),
    section VARCHAR(128),
    position INT,  -- 在文档中的位置
    token_count INT,
    quality_score FLOAT,
    metadata JSONB,
    created_at TIMESTAMP DEFAULT NOW()
);

-- 问答对（FAQ 优先匹配）
CREATE TABLE faq_pair (
    id BIGSERIAL PRIMARY KEY,
    tenant_id VARCHAR(64) NOT NULL,
    kb_id BIGINT REFERENCES knowledge_base(id),
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    question_emb vector(1024),  -- pgvector
    category VARCHAR(64),
    priority INT DEFAULT 0,
    use_count INT DEFAULT 0,
    like_count INT DEFAULT 0,
    created_at TIMESTAMP DEFAULT NOW(),
    updated_at TIMESTAMP DEFAULT NOW()
);

-- 反馈表（持续学习）
CREATE TABLE feedback (
    id BIGSERIAL PRIMARY KEY,
    session_id VARCHAR(64),
    question TEXT,
    answer TEXT,
    chunk_ids JSONB,  -- 引用的切片
    rating INT,  -- 1-5
    feedback_type VARCHAR(32),  -- wrong/partial/good
    comment TEXT,
    created_at TIMESTAMP DEFAULT NOW()
);
```

#### pgvector FAQ 优先匹配

```python
# FAQ 优先匹配：相似度 > 0.92 直接返回答案
def faq_match(query: str, top_k: int = 3, threshold: float = 0.92):
    query_emb = embedding_service.embed(query)
    results = db.execute("""
        SELECT question, answer, 1 - (question_emb <=> %s) AS similarity
        FROM faq_pair
        WHERE 1 - (question_emb <=> %s) > %s
        ORDER BY question_emb <=> %s
        LIMIT %s
    """, (query_emb, query_emb, threshold, query_emb, top_k))
    return results
```

### 5.3 缓存层（Redis）

#### 缓存策略

```python
# 多级缓存
class CacheManager:
    def __init__(self):
        self.l1_cache = {}  # 进程内
        self.l2_cache = redis_client  # Redis
        self.l3_cache = None  # CDN（用于静态资源）
    
    def get_query_result(self, query_hash: str):
        # L1: 内存缓存（毫秒级）
        if query_hash in self.l1_cache:
            return self.l1_cache[query_hash]
        
        # L2: Redis 缓存（10ms）
        cached = self.l2_cache.get(f"rag:{query_hash}")
        if cached:
            self.l1_cache[query_hash] = cached
            return cached
        
        return None
    
    def set_query_result(self, query_hash: str, result: dict, ttl: int = 3600):
        # L1
        self.l1_cache[query_hash] = result
        # L2
        self.l2_cache.setex(f"rag:{query_hash}", ttl, json.dumps(result))
```

#### 缓存 Key 设计

```
rag:query:{query_hash}        # 检索结果缓存
rag:embed:{text_hash}         # embedding 缓存
rag:answer:{query_hash}       # 完整答案缓存
hot:questions:{tenant_id}     # 热门问题
```

#### 缓存策略

| 类型 | TTL | 命中率 | 说明 |
|---|---|---|---|
| Embedding | 7 天 | 30% | 重复问题复用 |
| 检索结果 | 1 小时 | 25% | 相同 query 复用 |
| 完整答案 | 24 小时 | 15% | FAQ 答案复用 |
| 热门问题 | 5 分钟 | — | 实时排行 |

---

## 第六部分：检索层（核心）

### 6.1 检索 Pipeline

```
用户问题
  ↓
Query 预处理（分词、纠错、改写）
  ↓
Query 增强（实体识别、关键词扩展）
  ↓
Query Embedding
  ↓
┌──────────┬──────────┬──────────┐
│  向量召回  │ 关键词召回 │  FAQ 召回  │  ← 多路召回
└──────────┴──────────┴──────────┘
  ↓
结果融合（RRF / 加权）
  ↓
Rerank（重排序）
  ↓
过滤（敏感词、低质量、重复）
  ↓
Top-K 切片
  ↓
Prompt 构造
```

### 6.2 多路召回

#### 召回策略

| 召回 | 工具 | 召回量 | 说明 |
|---|---|---|---|
| **向量召回** | Milvus | Top 50 | 语义相似 |
| **关键词召回** | BM25 | Top 30 | 精确匹配 |
| **FAQ 召回** | pgvector | Top 5 | 已知问答 |
| **结构化召回** | SQL | 动态 | 元数据过滤 |

#### 实现代码

```python
class MultiRecall:
    def recall(self, query: str, filters: dict) -> List[Chunk]:
        results = []
        
        # 1. 向量召回
        vector_results = self.vector_recall(
            query=query,
            top_k=50,
            filter=filters
        )
        results.extend(vector_results)
        
        # 2. 关键词召回（BM25）
        keyword_results = self.keyword_recall(
            query=query,
            top_k=30,
            filter=filters
        )
        results.extend(keyword_results)
        
        # 3. FAQ 召回
        faq_results = self.faq_recall(
            query=query,
            top_k=5,
            threshold=0.85
        )
        results.extend(faq_results)
        
        # 4. 结果融合
        merged = self.merge_results(results, top_k=30)
        
        return merged
    
    def merge_results(self, results: List, top_k: int) -> List:
        """RRF (Reciprocal Rank Fusion) 融合"""
        scores = {}
        for result_list in results:
            for rank, chunk in enumerate(result_list):
                if chunk.id not in scores:
                    scores[chunk.id] = 0
                # RRF 公式
                scores[chunk.id] += 1 / (60 + rank + 1)
        
        # 按分数排序
        sorted_chunks = sorted(scores.items(), key=lambda x: -x[1])[:top_k]
        return [chunk for chunk_id, score in sorted_chunks]
```

### 6.3 Rerank（重排序）

#### 重排序模型

| 模型 | 性能 | 速度 | 部署 | 推荐 |
|---|---|---|---|---|
| **BGE-Reranker-v2-M3** | 优 | 中 | 开源 | ✅ 主选 |
| Cohere Rerank-3 | 优 | 快 | 商用 SaaS | 备选（合规慎用） |
| Jina Rerank | 良 | 快 | 商用 | 备选 |
| 自研 Cross-Encoder | 良 | 慢 | 自建 | 不推荐 |

**主选：BGE-Reranker-v2-M3**
- 多语言支持（中/英）
- 与 BGE-M3 Embedding 配套
- 开源可商用

#### 重排序 Pipeline

```python
class Reranker:
    def __init__(self, model_name="BAAI/bge-reranker-v2-m3"):
        self.model = AutoModelForSequenceClassification.from_pretrained(model_name)
        self.tokenizer = AutoTokenizer.from_pretrained(model_name)
    
    def rerank(self, query: str, chunks: List[Chunk], top_k: int = 8) -> List[Chunk]:
        # 1. 构造 query-document pairs
        pairs = [[query, chunk.text] for chunk in chunks]
        
        # 2. 模型推理
        inputs = self.tokenizer(
            pairs, 
            padding=True, 
            truncation=True, 
            return_tensors='pt', 
            max_length=512
        )
        scores = self.model(**inputs).logits.squeeze(-1)
        
        # 3. 排序
        ranked = sorted(zip(chunks, scores), key=lambda x: -x[1])
        
        return [chunk for chunk, score in ranked[:top_k]]
```

#### 性能优化

| 优化 | 效果 |
|---|---|
| **GPU 推理** | 提速 10x |
| **批处理** | 提速 3x |
| **截断输入** | 减少 30% 时间 |
| **缓存** | 重复 query 0ms |
| **量化** (FP16) | 提速 2x |

### 6.4 过滤策略

#### 多级过滤

```python
class ChunkFilter:
    def filter(self, chunks: List[Chunk], context: dict) -> List[Chunk]:
        # 1. 质量过滤
        chunks = [c for c in chunks if c.quality_score >= 0.6]
        
        # 2. 时效性过滤
        chunks = [c for c in chunks if self.is_valid(c, context.time)]
        
        # 3. 多样性过滤（MMR）
        chunks = self.mmr_filter(chunks, lambda_param=0.5, top_k=8)
        
        # 4. 敏感词过滤
        chunks = [c for c in chunks if not self.contains_sensitive(c.text)]
        
        # 5. 去重
        chunks = self.deduplicate(chunks)
        
        return chunks
    
    def mmr_filter(self, chunks, lambda_param=0.5, top_k=8):
        """最大边际相关性：兼顾相关性与多样性"""
        selected = []
        candidates = chunks.copy()
        
        while len(selected) < top_k and candidates:
            # 计算 MMR 分数
            mmr_scores = []
            for c in candidates:
                relevance = c.score
                diversity = max([
                    self.similarity(c, s) for s in selected
                ]) if selected else 0
                mmr = lambda_param * relevance - (1 - lambda_param) * diversity
                mmr_scores.append(mmr)
            
            # 选择最高分
            best_idx = np.argmax(mmr_scores)
            selected.append(candidates.pop(best_idx))
        
        return selected
```

### 6.5 上下文融合

#### Prompt 构造

```python
class PromptBuilder:
    def build(self, query: str, chunks: List[Chunk], character: Character) -> str:
        # 1. 角色设定
        system = character.system_prompt
        
        # 2. 上下文拼接
        context_parts = []
        for i, chunk in enumerate(chunks):
            source = f"[{i+1}] {chunk.exhibit_name or '展馆资料'}"
            context_parts.append(f"{source}\n{chunk.text}")
        context = "\n\n".join(context_parts)
        
        # 3. Few-shot 示例（可选）
        examples = self.get_examples(character.id)
        
        # 4. 用户问题
        user_query = query
        
        # 5. 构造完整 Prompt
        prompt = f"""你是 {character.name}，{character.persona}。

【参考资料】
{context}

【示例问答】
{examples}

【用户问题】
{user_query}

【回答要求】
1. 基于参考资料回答，不要编造
2. 不要说"根据资料"等套话
3. 用自然的口语化表达
4. {character.style_hint}
5. 长度 50-200 字

请回答："""
        
        return prompt
```

---

## 第七部分：生成层

### 7.1 LLM 推理

#### 模型选择策略

| 场景 | 模型 | 延迟 | 成本 |
|---|---|---|---|
| 简单问答 | Qwen2.5-7B（边缘） | < 200ms | 极低 |
| 普通对话 | Qwen2.5-72B | < 500ms | 中 |
| 复杂推理 | DeepSeek-V3 | < 800ms | 中 |
| 国际客户 | GPT-4o | < 600ms | 高 |

#### 推理优化

```python
class LLMService:
    def __init__(self):
        self.local_model = LocalQwen7B()  # 边缘
        self.cloud_model = QwenAPI()       # 云端
        self.backup_model = DeepSeekAPI()  # 备用
    
    async def generate(self, prompt: str, complexity: str = "normal"):
        try:
            if complexity == "simple" and self.local_model.is_available():
                return await self.local_model.generate(prompt, max_tokens=300)
            else:
                return await self.cloud_model.generate(
                    prompt, 
                    max_tokens=500, 
                    temperature=0.7,
                    stream=True
                )
        except Exception as e:
            # 失败切换备用
            return await self.backup_model.generate(prompt)
```

### 7.2 流式输出

```python
async def stream_generate(self, prompt: str):
    """流式生成，边生成边输出"""
    response = await self.cloud_model.stream_generate(prompt)
    
    full_text = ""
    async for chunk in response:
        full_text += chunk.text
        yield {
            "text": chunk.text,
            "delta": chunk.text,
            "done": False
        }
    
    yield {
        "text": "",
        "delta": "",
        "done": True,
        "full": full_text
    }
```

### 7.3 答案质量控制

#### 后处理

```python
class AnswerProcessor:
    def process(self, raw_answer: str, context: dict) -> str:
        # 1. 去除"幻觉"标记
        answer = self.remove_hallucination_markers(raw_answer)
        
        # 2. 长度控制
        if len(answer) > 300:
            answer = self.truncate(answer, max_len=300)
        
        # 3. 添加来源标注
        if context.get('show_source'):
            answer += f"\n\n📖 来源：{', '.join(context['sources'])}"
        
        # 4. 敏感词过滤
        answer = self.filter_sensitive(answer)
        
        # 5. 角色化调整
        answer = self.adjust_to_character(answer, context['character'])
        
        return answer
```

#### 质量评估

| 维度 | 评估方式 | 通过标准 |
|---|---|---|
| **相关性** | 答案与问题的相关度 | ≥ 0.9 |
| **准确性** | 答案的事实正确性 | ≥ 0.95 |
| **完整性** | 答案的信息完整度 | ≥ 0.8 |
| **流畅性** | 语言通顺自然 | 人工抽检 ≥ 4/5 |
| **安全性** | 不含敏感违规 | 100% |

---

## 第八部分：运营层

### 8.1 冷启动方案

#### 最小可行知识库（1 周上线）

```python
# 1. 模板化知识库
TEMPLATES = {
    "博物馆通用": {
        "FAQ": [
            {"q": "门票多少？", "a": "门票免费，需预约..."},
            {"q": "开放时间？", "a": "周二至周日 9:00-17:00..."},
            {"q": "如何参观？", "a": "建议路线..."},
            # ... 50 条
        ],
        "展品资料": "从官网/百科导入",
        "展馆信息": "运营人员填写"
    },
    "科技馆": {...},
    "企业展厅": {...}
}

# 2. 1 周冷启动
Day 1-2: 爬取展馆官网 + 百科
Day 3-4: 运营编辑核心 FAQ
Day 5-6: 知识入库 + 测试
Day 7: 上线
```

#### 冷启动策略

| 阶段 | 内容 | 时间 |
|---|---|---|
| **Day 1-2** | 爬取官网/百科资料 | 自动化 |
| **Day 3** | 导入 50-100 条核心 FAQ | 运营 |
| **Day 4** | 录入 10-20 件核心展品 | 运营+专家 |
| **Day 5-6** | 知识入库 + 答案测试 | 工程 |
| **Day 7** | 灰度上线 | 全员 |

### 8.2 知识更新

#### 更新 Pipeline

```
运营编辑 → 提交变更
   ↓
审核流（可选）
   ↓
异步处理（OCR / 切片 / Embedding）
   ↓
版本管理
   ↓
热更新到 Milvus
   ↓
灰度验证
   ↓
全量生效
```

#### 实时更新示例

```python
# 单条问答实时更新
async def update_faq(faq: FAQItem):
    # 1. 入库 PG
    await db.insert('faq_pair', faq.to_dict())
    
    # 2. Embedding + 写入 Milvus
    embedding = embedding_service.embed(faq.question)
    await milvus.insert(
        collection='faq',
        data=[{
            'id': faq.id,
            'vector': embedding,
            'question': faq.question,
            'answer': faq.answer
        }]
    )
    
    # 3. 失效缓存
    redis.delete(f"rag:answer:{hash(faq.question)}")
    
    # 4. 通知
    await notify_admin(f"FAQ 更新：{faq.question}")
```

#### 版本管理

```python
class KnowledgeVersion:
    """知识版本管理"""
    
    def snapshot(self, kb_id: int) -> str:
        """创建快照"""
        snapshot_id = generate_id()
        # 复制所有切片到 snapshot 集合
        # Milvus: collection_alias
        # PG: 快照表
        return snapshot_id
    
    def rollback(self, kb_id: int, snapshot_id: str):
        """回滚到指定版本"""
        # Milvus: 切换 collection alias
        # PG: 恢复快照表
        pass
    
    def compare(self, kb_id: int, v1: str, v2: str) -> Diff:
        """对比两个版本"""
        pass
```

### 8.3 反馈闭环

#### 用户反馈类型

| 反馈 | 处理 |
|---|---|
| 👍 点赞 | 正样本，自动加权 |
| 👎 点踩 | 进入审核队列 |
| 文字反馈 | NLP 分析 + 人工处理 |
| "答错了" | 强制转人工 + 标注 |
| "再讲讲" | 触发追问 / 深度讲解 |

#### 反馈处理 Pipeline

```python
class FeedbackProcessor:
    async def process(self, feedback: Feedback):
        # 1. 记录反馈
        await db.insert('feedback', feedback.to_dict())
        
        # 2. 分析
        if feedback.rating <= 2:
            # 低分：自动派单
            await self.create_ticket(
                type='knowledge_quality',
                content=feedback.comment,
                priority='P1'
            )
        elif feedback.feedback_type == 'wrong':
            # 答错：进入待修复
            await self.mark_chunk_for_review(
                feedback.chunk_ids
            )
        
        # 3. 知识更新
        if feedback.is_new_faq:
            # 转化为 FAQ
            await self.create_faq_from_feedback(feedback)
```

### 8.4 质量监控

#### 监控指标

```python
# 知识质量看板
metrics = {
    # 覆盖率
    "knowledge_coverage": "已回答/总问题",
    "unanswered_rate": "未命中/总问题",
    
    # 准确率
    "answer_accuracy": "正确回答/总回答",
    "user_satisfaction": "评分均值",
    
    # 召回率
    "recall_at_5": "Top5 中相关占比",
    "recall_at_10": "Top10 中相关占比",
    
    # 性能
    "search_latency_p50": "检索延迟中位数",
    "search_latency_p95": "检索延迟 P95",
    
    # 运营
    "doc_count": "文档总数",
    "chunk_count": "切片总数",
    "faq_count": "FAQ 总数",
    "update_frequency": "周更新次数"
}
```

#### 自动巡检

```python
class KnowledgeHealthCheck:
    """每日自动巡检"""
    
    async def run(self):
        issues = []
        
        # 1. 检测未覆盖问题
        unanswered = await self.get_recent_unanswered()
        if len(unanswered) > 50:
            issues.append("未覆盖问题激增")
        
        # 2. 检测答案质量下降
        recent_accuracy = await self.get_recent_accuracy()
        if recent_accuracy < 0.9:
            issues.append("答案准确率下降")
        
        # 3. 检测知识陈旧
        outdated = await self.get_outdated_docs()
        if outdated:
            issues.append(f"{len(outdated)} 个文档 30 天未更新")
        
        # 4. 检测异常切片
        bad_chunks = await self.get_low_quality_chunks()
        if len(bad_chunks) > 100:
            issues.append("低质量切片过多")
        
        # 5. 发送告警
        if issues:
            await send_alert(issues)
```

---

## 第九部分：展馆场景特化

### 9.1 展品知识结构

#### 展品元数据标准

```yaml
# 展品结构化数据
exhibit:
  id: "A-1023"
  name: "青铜方鼎"
  name_en: "Bronze Square Ding"
  category: "青铜器"
  subcategory: "礼器"
  era: "商代晚期"
  era_year: "-1300"
  discovered_year: "1939"
  discovered_location: "河南安阳殷墟"
  material: "青铜"
  size: "高 87cm, 口径 56cm"
  weight: "约 30kg"
  level: "国宝级"
  location: "二楼 3 号厅"
  images: ["url1", "url2"]
  audio_guide: "url"
  video_intro: "url"
  
  # 知识扩展
  history: "商代晚期的祭祀礼器..."
  art_value: "饕餮纹饰精美，反映了..."
  cultural_meaning: "象征王权与神权..."
  related_exhibits: ["B-2034", "C-1056"]
  fun_facts: ["这是迄今出土最大的方鼎"]
  
  # 多语种
  languages:
    zh-CN: { ... }
    en-US: { ... }
  
  # 互动
  interactive: 
    can_touch: false
    ar_available: true
    photo_allowed: true
```

### 9.2 多语种知识

#### 平行语料管理

```python
class MultilingualKnowledge:
    """多语种知识管理"""
    
    async def add_translation(self, chunk_id: str, language: str, text: str):
        # 1. 入库
        await db.insert('chunk_translation', {
            'chunk_id': chunk_id,
            'language': language,
            'text': text,
            'translation_method': 'human'  # or 'machine'
        })
        
        # 2. Embedding 不同语种
        vector = await embedding_service.embed(text, language=language)
        await milvus.insert_chunk_translation(
            chunk_id=chunk_id,
            language=language,
            vector=vector,
            text=text
        )
    
    async def search_multilingual(self, query: str, target_lang: str):
        # 1. Embedding 查询
        query_emb = await embedding_service.embed(query, language=target_lang)
        
        # 2. 在对应语种库中检索
        results = await milvus.search(
            vector=query_emb,
            filter=f'language == "{target_lang}"',
            top_k=10
        )
        return results
```

### 9.3 实时性

#### 时效性分级

| 时效级别 | 类型 | 更新频率 | 示例 |
|---|---|---|---|
| **永久** | 文物/历史 | 一次性 | 商代方鼎 |
| **长期** | 展厅信息 | 月度 | 展厅分布图 |
| **短期** | 临时展览 | 周度 | 暑期特展 |
| **实时** | 活动信息 | 实时 | 当日活动 |

#### 时效性过滤

```python
class TimelinessFilter:
    def filter(self, chunks: List[Chunk], current_time: datetime) -> List[Chunk]:
        result = []
        for chunk in chunks:
            # 检查时效
            if chunk.start_time and chunk.start_time > current_time:
                continue  # 还没开始
            if chunk.end_time and chunk.end_time < current_time:
                continue  # 已结束
            
            # 时效衰减
            if chunk.publish_time:
                age_days = (current_time - chunk.publish_time).days
                # 30 天内的临时展览优先级高
                if chunk.type == 'event' and age_days > 30:
                    chunk.score *= 0.5  # 衰减
            
            result.append(chunk)
        return result
```

### 9.4 个性化（V2.0 评估）

```python
# 基于用户画像的个性化
class Personalization:
    def personalize(self, results: List[Chunk], user: User) -> List[Chunk]:
        # 1. 儿童 → 趣味化
        if user.age < 12:
            results = self.boost_fun_facts(results)
            results = self.simplify_language(results)
        
        # 2. 专业研究 → 深度内容
        elif user.type == 'researcher':
            results = self.boost_academic_content(results)
        
        # 3. 国际游客 → 英文为主
        elif user.language == 'en':
            results = self.boost_english_content(results)
        
        return results
```

---

## 第十部分：性能优化

### 10.1 性能指标

| 指标 | 目标 | 当前 |
|---|---|---|
| 检索 P50 | < 200ms | — |
| 检索 P95 | < 500ms | — |
| 端到端 P50 | < 1.0s | — |
| 端到端 P95 | < 1.5s | — |
| 召回率@5 | ≥ 90% | — |
| 准确率 | ≥ 95% | — |
| 索引容量 | 1000万切片 | — |
| QPS | 1000 | — |

### 10.2 优化手段

#### Embedding 优化

```python
# 1. GPU 加速
model = model.cuda()

# 2. FP16 量化
model = model.half()

# 3. 批处理
embeddings = model.encode(texts, batch_size=64)

# 4. 缓存
@functools.lru_cache(maxsize=10000)
def cached_embed(text_hash):
    return model.encode(text)

# 5. 预计算（热门 query）
for query in hot_queries:
    precompute_embedding(query)
```

#### Milvus 优化

```python
# 1. 索引调优
index_params = {
    "metric_type": "COSINE",
    "index_type": "HNSW",
    "params": {"M": 16, "efConstruction": 200}
}

# 2. 搜索参数
search_params = {
    "metric_type": "COSINE",
    "params": {"ef": 100}  # 越大越准
}

# 3. Partition 隔离
# - 按 tenant_id 分区
# - 按 language 分区

# 4. GPU 加速（Milvus 2.4+）
```

#### 检索优化

```python
# 1. 多级缓存
def get_answer(query):
    cache_key = hash(query)
    cached = cache.get(cache_key)
    if cached:
        return cached
    
    # 2. 异步并行
    vector_results, keyword_results = await asyncio.gather(
        vector_search(query),
        keyword_search(query)
    )
    
    # 3. 早期返回
    if faq_match(query, threshold=0.95):
        return faq.answer  # 直接返回 FAQ
    
    # 4. 流式输出
    return stream_generate(prompt)
```

### 10.3 容量规划

#### 数据量预估

| 指标 | Year 1 | Year 2 | Year 3 |
|---|---|---|---|
| 展馆数 | 30 | 200 | 500 |
| 单馆展品 | 200 | 300 | 400 |
| 单展品切片 | 20 | 30 | 40 |
| **总切片数** | **12 万** | **180 万** | **800 万** |
| 总文档数 | 6,000 | 60,000 | 200,000 |
| 单切片 KB | 2KB | 2KB | 2KB |
| **存储** | **2.4GB** | **36GB** | **160GB** |

#### 服务器配置

| 组件 | 数量 | 配置 |
|---|---|---|
| Milvus Query | 3 | 8C16G, GPU 24GB |
| Milvus Index | 3 | 16C32G, GPU 48GB |
| Milvus Data | 3 | 8C16G, 4TB SSD |
| Embedding | 2 | GPU A100 |
| Rerank | 1 | GPU A100 |
| LLM 推理 | 2 | GPU A100 (Qwen 72B INT4) |
| PG | 2 主 2 从 | 16C64G, 1TB SSD |
| Redis | 3 | 16C32G, 100GB |

---

## 第十一部分：验收标准

### 11.1 功能验收

- [ ] 多源数据接入（10+ 种）
- [ ] OCR 解析（5+ 种文档）
- [ ] 切片策略（语义切片 + 层次切片）
- [ ] Embedding（BGE-M3 多语言）
- [ ] 向量检索（Milvus HNSW）
- [ ] 关键词检索（BM25）
- [ ] Rerank（BGE-Reranker）
- [ ] 多路召回融合
- [ ] 过滤（质量/敏感/重复/多样性）
- [ ] Prompt 构造（角色化）
- [ ] 流式输出
- [ ] 多语种支持
- [ ] 反馈闭环
- [ ] 冷启动 1 周上线

### 11.2 性能验收

- [ ] 检索 P50 < 200ms
- [ ] 检索 P95 < 500ms
- [ ] 端到端 P95 < 1.5s
- [ ] 召回率@5 ≥ 90%
- [ ] 准确率 ≥ 95%
- [ ] QPS ≥ 500
- [ ] 1000 万切片稳定运行

### 11.3 质量验收

- [ ] 1000 条测试问题，准确率 ≥ 95%
- [ ] 多场景测试（迎宾/讲解/互动/异常）
- [ ] 多语种测试（中英各 500 条）
- [ ] 边界测试（无答案/敏感/超长）
- [ ] 用户满意度 ≥ 4.5/5

---

## 第十二部分：实施计划

### 12.1 8 周落地计划

| 阶段 | 周次 | 任务 |
|---|---|---|
| **W1 准备** | 第 1 周 | 团队组建 / 需求确认 / 选型采购 |
| **W2 数据** | 第 2 周 | 数据采集 / OCR / 解析 |
| **W3 处理** | 第 3 周 | 切片 / Embedding / 入库 |
| **W4 检索** | 第 4 周 | Milvus 部署 / 检索 Pipeline |
| **W5 重排** | 第 5 周 | Rerank / 多路融合 / 过滤 |
| **W6 集成** | 第 6 周 | LLM 集成 / Prompt / 流式 |
| **W7 测试** | 第 7 周 | 性能 / 质量 / 压力测试 |
| **W8 上线** | 第 8 周 | 灰度 / 优化 / 正式上线 |

### 12.2 团队配置

| 角色 | 人数 | 职责 |
|---|---|---|
| NLP 工程师 | 2 | RAG、Embedding、Prompt |
| 后端工程师 | 2 | Pipeline、API、存储 |
| 数据工程师 | 1 | 数据采集、清洗、ETL |
| 算法工程师 | 1 | 切片、检索、调优 |
| 内容运营 | 1 | 知识编辑、QA |
| PM | 1 | 协调、需求 |
| **合计** | **8** | — |

### 12.3 风险评估

| 风险 | 等级 | 应对 |
|---|---|---|
| LLM API 涨价 | 高 | 自建 + 多家供应商 |
| OCR 准确率不达 | 中 | 人工标注 + 多个 OCR 引擎融合 |
| 向量库性能 | 中 | 提前压测 / GPU 加速 |
| Embedding 模型 | 中 | 多模型备选 |
| 知识陈旧 | 中 | 定期巡检 + 自动告警 |
| 答案幻觉 | 高 | 答案溯源 + 拒答机制 |

### 12.4 关键里程碑

| 里程碑 | 时间 | 验收 |
|---|---|---|
| M1: 数据 Pipeline 通 | W2 | 文档可解析入库 |
| M2: 检索可用 | W4 | Top10 召回率 ≥ 80% |
| M3: 端到端通 | W6 | 100 条测试 90% 满意 |
| M4: 性能达标 | W7 | P95 < 1.5s |
| M5: 正式上线 | W8 | 1 个展馆试运行 |

---

## 第十三部分：核心代码示例

### 13.1 完整 RAG 调用

```python
class RAGService:
    """完整 RAG 服务"""
    
    def __init__(self):
        self.embedder = BGEEmbedding()
        self.vector_db = MilvusClient()
        self.reranker = BGEReranker()
        self.llm = QwenAPI()
        self.cache = RedisCache()
    
    async def query(
        self, 
        question: str, 
        tenant_id: str,
        character_id: str = None,
        top_k: int = 8
    ) -> RAGResponse:
        """完整 RAG 查询"""
        start_time = time.time()
        
        # 1. 缓存检查
        cache_key = f"rag:{hash(question + tenant_id)}"
        cached = await self.cache.get(cache_key)
        if cached:
            return RAGResponse.from_dict(cached)
        
        # 2. Query 增强
        enriched_query = self.enhance_query(question)
        
        # 3. Embedding
        query_vector = await self.embedder.embed_query(enriched_query)
        
        # 4. 多路召回
        vector_chunks = await self.vector_db.search(
            vector=query_vector,
            filter=f'tenant_id == "{tenant_id}"',
            top_k=50
        )
        keyword_chunks = await self.bm25_search(question, tenant_id, top_k=30)
        faq_chunks = await self.faq_search(question, tenant_id, top_k=5)
        
        # 5. 融合去重
        merged = self.merge_results(vector_chunks, keyword_chunks, faq_chunks)
        
        # 6. Rerank
        reranked = await self.reranker.rerank(question, merged, top_k=top_k)
        
        # 7. 过滤
        filtered = self.filter_chunks(reranked)
        
        # 8. 构造 Prompt
        prompt = self.build_prompt(question, filtered, character_id)
        
        # 9. LLM 生成
        answer = await self.llm.generate(prompt, stream=False)
        
        # 10. 后处理
        final = self.post_process(answer, filtered)
        
        # 11. 缓存
        result = RAGResponse(
            answer=final,
            sources=[c.to_dict() for c in filtered],
            latency=time.time() - start_time
        )
        await self.cache.set(cache_key, result.to_dict(), ttl=3600)
        
        return result
    
    def enhance_query(self, query: str) -> str:
        """Query 增强：识别实体并扩展"""
        # 实体识别
        entities = self.extract_entities(query)
        # 关键词扩展
        keywords = self.expand_keywords(entities)
        # 组合
        return query + " " + " ".join(entities + keywords)
```

### 13.2 知识库管理 API

```python
# FastAPI 示例
from fastapi import FastAPI, UploadFile, BackgroundTasks

app = FastAPI()

@app.post("/api/v1/kb/documents")
async def upload_document(
    file: UploadFile,
    kb_id: int,
    background_tasks: BackgroundTasks
):
    """上传文档"""
    # 1. 保存文件
    file_path = await save_upload(file)
    
    # 2. 创建文档记录
    doc_id = await db.insert('document', {
        'kb_id': kb_id,
        'file_path': file_path,
        'file_type': file.content_type,
        'parse_status': 'pending'
    })
    
    # 3. 异步处理
    background_tasks.add_task(process_document, doc_id)
    
    return {"doc_id": doc_id, "status": "pending"}

@app.post("/api/v1/kb/faqs")
async def create_faq(faq: FAQCreate):
    """创建 FAQ"""
    # Embedding
    embedding = await embedder.embed(faq.question)
    
    # 入库
    faq_id = await db.insert('faq_pair', {
        **faq.dict(),
        'question_emb': embedding
    })
    
    return {"faq_id": faq_id}

@app.get("/api/v1/kb/search")
async def search(
    q: str,
    kb_id: int,
    top_k: int = 10
):
    """检索测试"""
    results = await rag_service.query(q, kb_id)
    return results
```

---

## 附录

### A. 配套文档

| 文档 | 说明 |
|---|---|
| `../技术选型对比表_v1.0.md` | 技术选型（Milvus/BGE 等） |
| `../PRD_MRD_数字人展馆导览_v1.0.md` | F4.x 知识库需求 |
| `../解决方案_数字人展馆导览.md` | 整体架构 |

### B. 推荐学习资源

- [Milvus 官方文档](https://milvus.io/docs)
- [BGE 模型 GitHub](https://github.com/FlagOpen/FlagEmbedding)
- [LangChain 文档](https://python.langchain.com)
- [RAG 综述论文](https://arxiv.org/abs/2312.10997)

### C. 联系窗口

| 角色 | 负责人 |
|---|---|
| NLP 负责人 | 待定 |
| 后端负责人 | 待定 |
| 数据负责人 | 待定 |
| 内容运营负责人 | 待定 |

### D. 待补充

- [ ] A/B 测试框架
- [ ] 知识图谱集成（V2.0）
- [ ] 多模态 RAG（图、文、音）
- [ ] Agent 化（V2.0）
- [ ] 答案质量自动评估

---

**文档结束**

> 本文档是技术选型表的深度展开，是 RAG 系统的实施蓝图。
> 任何架构变更需更新本文档，并同步更新技术选型表。
> 知识库系统是数字人产品的"大脑"，需要持续投入运营。
