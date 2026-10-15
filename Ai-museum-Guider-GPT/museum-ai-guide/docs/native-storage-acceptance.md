# 2026-10-15：隔离原生存储验收补充

本轮补齐 AC-111～AC-120 后留下的本地存储验证：使用临时 PostgreSQL 与真实 Redis 进程运行严格回归，
验证 PostgreSQL 展厅目录 CAS、知识证据备份恢复及恢复后的审核撤销。
测试数据全部自制，未连接或修改已配置的开发/生产数据库。

## 实测范围

- PostgreSQL：本机既有 Homebrew 16.15；用 initdb 建立临时集群、随机端口、随机密码和测试角色。
- Redis：官方仓库固定 7.4.11 标签，提交 `aaf0ce63b3239f4b51f86ca1da8711b055721993`，本地编译。
- 两个服务只监听 127.0.0.1；密码只放在私有临时文件与子进程环境，不写入报告或命令行。
- 测试前清除继承的 PG* 连接选项，防止 PGHOSTADDR/PGSERVICE 等把命令重定向到既有数据库。
- 自建 museum_source 与 museum_restore 两个临时库；临时集群关闭后整个目录删除。
- 报告和日志分开：公开报告只含版本、状态和统计；日志放在模式 700 的忽略目录。

Redis 来源使用[官方发布标签](https://github.com/redis/redis/releases/tag/7.4.11)及官方 Git 仓库固定提交。
下载站 tarball 请求受限，因此没有使用或声称校验通过该 tarball；构建使用 Git checkout。
[运行时来源记录](evaluation/native-runtime-provenance.json)包含实际提交、工作树检查、源归档与二进制 SHA256。
Redis 编译缓存保留在 `var/native-runtime/`，未安装全局 redis-server，也没有注册系统服务。
这只是测试运行时，不是生产 Redis 镜像选择或授权审计结论。

## 结果口径

[完整实测记录](evaluation/native-storage-report.json)保留完整回归结果，最终数字以该报告为准。
此前四项外部存储测试本轮全部实际运行，包括 PostgreSQL 迁移/CRUD/证据表及 Redis 快照 TTL、CAS、跨 Resolver 可见性。

独立于 pytest，演练还验证：

1. 在 PostgreSQL 上创建、上传、绑定并审批自制来源与断言，Evidence Gate 得到 CONFIRMED。
2. 发布真实 PostgreSQL 存储的展厅目录，两个独立 engine 并发发布同一 revision，只有一个成功，另一个返回版本冲突。
3. 使用实际 pg_dump 产生自定义格式备份，再用实际 pg_restore 恢复到不同且为空的测试库。
4. 在恢复库重新打开 Knowledge Gateway/SQLCatalogueStore，知识证据仍为 CONFIRMED、目录 revision 为 2。
5. 在恢复库撤销断言审核，证据立即变为 UNKNOWN。
6. 对原始库、非空恢复库再次请求恢复，必须返回明确的 ValueError 拒绝；失败后恢复库的撤销状态保持 UNKNOWN。

这些结论限定为本机 macOS 的 PostgreSQL 16.15 与 Redis 7.4.11、自制数据和单机回环连接。
不能据此勾选真实馆藏迁移、Linux 容器、云数据库、物理设备或生产恢复验收。

## 复现

入口 `scripts/run_isolated_storage_regression.py` 不下载软件或启动系统服务，要求操作者提供可信本地 PostgreSQL 与 Redis 可执行文件。
默认 PG 路径取 pg_config 所在目录；也可显式指定匹配的 initdb/postgres/pg_dump/pg_restore 目录。

```bash
.venv/bin/python scripts/run_isolated_storage_regression.py \
  --pg-bin /path/to/postgresql/bin \
  --redis-server /path/to/redis-server \
  --artifacts var/native-storage-regression \
  --output docs/evaluation/native-storage-report.json
```

没有 Redis 二进制时，本次隔离构建的操作为：

```bash
git clone --depth 1 --branch 7.4.11 https://github.com/redis/redis.git var/native-runtime/redis-7.4.11
git -C var/native-runtime/redis-7.4.11 rev-parse HEAD
# 必须核对为上方固定提交后再构建。
make -C var/native-runtime/redis-7.4.11 -j2 MALLOC=libc BUILD_TLS=no redis-server
```

有既有缓存时不重复 clone。原生测试路径使用 `--redis-server var/native-runtime/redis-7.4.11/src/redis-server`。
需要系统已有编译器、make、PostgreSQL 工具和项目 Python 依赖；本脚本不会修改包管理器或系统配置。

该入口运行严格的 `run_full_regression.py --require-integrations`，零 skip 才能成功。
所有数据库 URL 只传给子进程，仍由现有业务 Gateway 执行知识/展厅写入；数据库创建/恢复属于独立可信运维命令。
临时服务由脚本直接持有 Popen 句柄，正常退出或异常时仅停止它自己启动的进程。
端口竞争、启动失败或门禁失败会返回非零，不能降级为内存/fakeredis 冒充真实存储通过。

## 尚未解除的试点条件

Docker daemon 仍不可连接，Hosted CI 和 Linux 容器构建/运行未执行。
真实语音供应商、Realtime/Agent 会话桥接、UE5/MetaHuman 与实体设备、真实 72 小时长测仍待验收。
生产数据库的加密/异地备份、RPO/RTO、Redis AOF 恢复与不可兼容迁移回退不在本轮通过范围。
原始 [试点部署清单](pilot-deployment-checklist.md)保持待实际目标验收，本轮不会把组合清单项整体勾选为通过。

最终结果：**453 passed、0 skipped、1 warning**。lint、99 文件格式、60 个源文件类型与 diff 检查通过，
详见[质量记录](evaluation/native-storage-quality-report.json)。pytest 警告仍为已有 Starlette TestClient 的 httpx 弃用提示。
