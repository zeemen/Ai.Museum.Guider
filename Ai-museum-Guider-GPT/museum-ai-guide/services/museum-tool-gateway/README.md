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
