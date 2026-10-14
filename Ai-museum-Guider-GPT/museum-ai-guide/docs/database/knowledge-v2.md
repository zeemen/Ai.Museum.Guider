# Knowledge schema v2 — AC-031～AC-040

v0001保持冻结。v0002仅添加以下表，复制v1表定义用于解析外键，不修改v1表：

| 表 | 关系／约束 | 索引 |
|---|---|---|
| knowledge_chunk_entity | (chunk_id,entity_id)主键，分别引用chunk/entity；级联清理绑定 | entity_id |
| knowledge_assertion | assertion_id主键；引用entity/source/chunk；保存source_version、predicate、review_status及契约payload | (entity_id,predicate)、source_id、chunk_id |
| knowledge_remote_chunk | (dataset_id,document_id,remote_chunk_id)主键；引用本地chunk | chunk_id |

Assertion内容不可原地修改，只有审核状态可以更新；source/chunk引用为RESTRICT，
避免删除被引用原文。实体删除级联清理该实体断言。映射重复登记相同目标幂等，
同一个远端chunk映射到不同本地chunk会拒绝。

entity_source与chunk_entity双重约束在网关与读查询中校验；多对多绑定不意味着
任何来源都可跨展品使用。评估时重新读取源版本、审核状态和关联，撤销即失效。

`migrate up`在事务内从v1加表、更新schema_version=2；PostgreSQL迁移advisory lock沿用。
`down-extension-empty`检查v2新表无任何记录后回滚v2，保留v1数据；有策展记录则拒绝。
`down-empty`检查所有v1/v2业务表均为空才删除整个知识schema。

已测：SQLite历史v1记录升级保留、v2空扩展回滚保留v1、非空扩展拒绝回滚；
隔离PostgreSQL16初始迁移／空库回滚、导入、chunk绑定、断言创建和demo证据拒绝确认。
