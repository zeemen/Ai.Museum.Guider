# CLAUDE.md — dh-protocol(协议契约仓)

## 本仓定位

展馆导览数字人项目的**协议单一事实源**。UE 客户端、本地编排服务、运营后台三端的全部通信契约在此定义并生成类型;任何一端不得私自定义或修改协议字段。本仓是三条开发线并行不互卡的地基,变更最谨慎。

## 目录结构

```
schemas/            # JSON Schema:统一事件信封 + 各事件 payload
enums/              # 枚举表(YAML 单一来源,生成到各语言)
errors/             # 统一返回码(20000/20001/40001/40002/50001/50002/50003)
examples/           # 每个事件类型至少一条合法样例 + 一条非法样例
generated/          # 生成产物:TypeScript / Python(pydantic)/ C++(UE 用)
tools/              # schema 校验与代码生成脚本
```

## 硬性契约(违反即打回)

1. **统一事件信封必含字段:** `schema_version / type / session_id / turn_id / generation_id / seq / ts_wall_ms / pts_ms / trace_id / payload`(裁决 R4);
2. **音频与高频 FaceFrame 禁止 Base64 JSON**——正式协议中媒体只允许二进制帧(带 stream_type/packet_seq/pts_ms/duration_ms/payload_len/校验字段);examples 里的 Base64 样例必须标注 `debug_only`;
3. **枚举以 enums/ 为唯一来源**,当前锁定:
   - emotion(6 类,裁决 R5):`neutral / happy / curious / thinking / sorry / welcome`
   - answer_mode:`rag / pregen / refuse / route / clarify`
   - dialog_state(12 态基线 + acting/error 子态)
   - net_mode:`0 在线 / 1 弱网 / 2 离线`
   - action_id:以 dh-assets 仓 manifest.json 为准,本仓只引用不复制;
4. **版本纪律:** 新增字段 = 向后兼容,minor 版本;删除/改义字段 = major 版本并出迁移说明;每次变更必须更新 examples 并通过 `tools/validate.py` 全量校验;
5. 时间体系:UTC 墙钟仅用于日志审计;音画同步只认 `pts_ms`(本轮 T0 起)与声卡播放游标。

## 变更流程

feature 分支 → 修改 schema + enums + examples → 跑 `tools/validate.py` 与三语言生成 → PR(必须写明影响的裁决编号与受影响端)→ 评审合并 → 打 tag(schema_version)。**不允许直接改 generated/ 目录**——它只能由生成脚本产出。

## 常用命令

```bash
python tools/validate.py           # 全量 schema 校验 + 样例合法性
python tools/generate.py --all     # 生成 TS/Python/C++ 类型
pytest tests/                      # 契约回归(合法样例通过、非法样例拒绝)
```

## 背景文档(只读参考)

《产品技术说明书 V2.0》§9 通信协议、§4 会话标识体系;《软件配置清单 V2.0》§8。裁决总账在 dh-docs 仓,协议相关裁决:R4(信封与四面分离)、R5(六情绪)、R6(打断门控)、R14(RTC 链路)。
