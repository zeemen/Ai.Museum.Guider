# Knowledge Foundation v1 — AC-021

## 模型与查询

MVP 为一个馆、30～50件展品。Knowledge Service 独占持久化实现；Agent／UE
只能调用 KnowledgeGateway，由 ToolGateway 校验业务工具参数及权限。

| 表 | 主键／关系 | 用途 |
|---|---|---|
| knowledge_source | source_id | 来源、A1～A7 authority标签、版本、审核状态 |
| knowledge_entity | entity_id | 展品／人物／时代／地点／概念；类型创建后不变 |
| knowledge_entity_alias | (entity_id, normalized) → entity | 标准名与别名；同名多个实体允许，解析返回歧义 |
| knowledge_exhibit | entity_id → entity | 展品扩展；(museum_id, inventory_number) 唯一 |
| knowledge_term | term_id | 标准术语、解释与读音 |
| knowledge_term_alias | normalized → term | 同一规范化术语只能归属一个 term |
| knowledge_pack | pack_id → exhibit | 展品知识包；(entity_id, language, version) 唯一 |
| knowledge_*_source | (owner_id, source_id) → 各业务表／source | 来源多对多关联，删除引用中的来源被拒绝 |
| knowledge_chunk | chunk_id → source | 文档摘要、定位、文本；(source_id,digest,locator) 唯一 |
| knowledge_schema_version | version | 显式迁移记录 |

引用与别名独立成表；JSON payload 保存通过契约校验的文档与展示字段。
用于约束／索引的标量字段在同一事务内由 payload 更新，不允许外部数据库写入。
外键对应删除行为：entity→exhibit/alias/pack级联；source引用为RESTRICT。
重要索引覆盖 alias.normalized、(museum_id,gallery_id)、pack.entity_id及来源外键。
这是基础数据层；尚未建立 Assertion／Evidence Gate 或 canonical Context。

## 迁移与回滚

`museum_knowledge.migrations.v0001` 是初始版本化 schema 快照，后续修改必须新增
迁移版本，不应修改已部署快照。`museum_knowledge.migrate up` 显式执行，API 不自动建表。
PostgreSQL 使用事务与迁移 advisory lock；SQLite 开启 foreign_keys并用作本地测试。

`down-empty` 只允许初始空库回滚；有任何业务记录时拒绝操作，不删除策展数据。
版本升级采用新增字段／表，再回填，再迁移读写的 expand-contract 路径。
生产应用迁移前应备份；本批仅实际操作了隔离临时 PostgreSQL实例和测试SQLite。

SQLAlchemy Engine 使用内置连接池；SQLite 内存测试使用 StaticPool。
本批没有负载测量或生产容量估算，连接池默认值仅用于开发，不视为生产调优。

PostgreSQL 集成测试使用 `KNOWLEDGE_TEST_POSTGRES_URL`，在该库新建随机
`ac021_*` schema，测试完成后只清理该测试 schema，不接触已有业务表。
连接角色需要 CREATE SCHEMA 权限。建议始终使用专门的测试数据库。
