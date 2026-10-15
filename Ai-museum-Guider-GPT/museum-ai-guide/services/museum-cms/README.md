# Museum Operations Console V0.1

Local FastAPI operator console for structured knowledge editing, document upload,
curator review, explicit question logs, UX cohorts/replay, scoped device heartbeats
and release manifests. Knowledge writes use the existing business Tool Gateway.

See [setup, role boundaries and acceptance](../../docs/AC-101-110.md).
Run `make regression` from the project root for all software gates.

The default console listens on loopback, collects no visitor question text and
has no live Agent/UE5 telemetry bridge. It is a single-database operations slice;
SSO, durable audit records and database-level concurrent edit CAS remain pending.
