# museum-tool-gateway

Foundation business-tool dispatcher used by KnowledgeGateway.
Each registration binds an immutable operation name, permission, JSON Schema and
handler. Calls reject unregistered tools, missing permission and invalid arguments
before handler invocation. The HTTP knowledge API derives Principal from configured
API keys; clients cannot supply their own permission list.

This batch registers knowledge operations only. Device tools, audit persistence,
policy engine, tenant scopes, production identity and standalone gateway transport
remain future work. No raw SQL, MQTT, shell or arbitrary HTTP tool is registered.

Curated assertion, text-binding and remote chunk mapping tools require
`evidence.curate`; read-only knowledge clients cannot approve evidence.
Gate/plan tools load stored provenance and do not accept client evidence verdicts.

ExhibitionGateway与显式SQL目录初始化/发布命令见[AC-081～AC-090](../../docs/AC-081-090.md)。
技能通过业务工具读取目录，发布仅授予exhibition.curate。
