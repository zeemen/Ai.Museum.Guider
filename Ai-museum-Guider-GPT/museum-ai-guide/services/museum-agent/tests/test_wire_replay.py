"""新入口（/v2 agent-events + CanonicalAgentBridge）的重放与幂等测试。

`agent-request-snapshot` 退出条件（legacy/README）的最后一项：
A 请求到可信 Context Resolver 的适配 ✅、权限 ✅、**重放** —— 本文件补齐。

红线语义：
- 同一 A 请求（同 request_id、同指纹）重放 → 返回同一响应、**不重复执行**副作用；
- 同 request_id、不同指纹 → `request_id_reused`(409)，绝不静默执行新内容。
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from museum_agent.api import TerminalRuntime, create_app
from museum_agent.canonical import validate_canonical
from museum_agent.canonical_bridge import CanonicalAgentBridge
from museum_agent.contracts import AgentError

from test_agent import OWNER, TerminalRuntime, create_app, runtime, wire_event, wire_request  # noqa: F401


def test_bridge_replay_of_readonly_request_is_deterministic_and_side_effect_free(runtime):
    supervisor, _, _, knowledge, sink = runtime
    bridge = CanonicalAgentBridge(supervisor)
    request = wire_request(runtime)
    first = bridge.respond(request, OWNER)
    replay = bridge.respond(request, OWNER)
    # 只读重放按设计重查证据（见 test_canonical_bridge_rechecks_evidence_on_repeat）：
    # 证据未变 → 响应确定相等；无论是否重算，都不得触碰设备/控制副作用。
    assert first == replay
    assert knowledge.calls, "read-only replay rechecks evidence by design"
    assert not sink.calls


def test_bridge_rejects_request_id_reuse_with_different_payload(runtime):
    supervisor, _, _, _, _ = runtime
    bridge = CanonicalAgentBridge(supervisor)
    request = wire_request(runtime)
    bridge.respond(request, OWNER)
    changed = {**request, "query": {**request["query"], "text": "它是什么年代的？"}}
    with pytest.raises(AgentError) as exc:
        bridge.respond(changed, OWNER)
    assert exc.value.code == "request_id_reused" and exc.value.status == 409


def test_v2_replay_returns_identical_payload_without_side_effects(runtime):
    terminals = {"t1": TerminalRuntime("test-key", OWNER, runtime[0])}
    client = TestClient(create_app(terminals, enable_canonical=True))
    headers = {"Authorization": "Bearer test-key", "X-Response-Seq": "13"}
    event = wire_event(runtime)
    first = client.post("/v2/agent-events", json=event, headers=headers)
    second = client.post("/v2/agent-events", json=event, headers=headers)
    assert first.status_code == second.status_code == 200
    # 信封的 event_id / ts 由服务端逐次生成，重放的判定落在 payload 上。
    assert first.json()["payload"] == second.json()["payload"]
    assert not runtime[4].calls, "replay must not reach device/control sinks"


def test_v2_rejects_request_id_reuse_with_tampered_payload(runtime):
    terminals = {"t1": TerminalRuntime("test-key", OWNER, runtime[0])}
    client = TestClient(create_app(terminals, enable_canonical=True))
    headers = {"Authorization": "Bearer test-key", "X-Response-Seq": "13"}
    event = wire_event(runtime)
    assert client.post("/v2/agent-events", json=event, headers=headers).status_code == 200
    tampered = {**event, "payload": {**event["payload"], "query": {**event["payload"]["query"], "text": "换一个问题"}}}
    result = client.post("/v2/agent-events", json=tampered, headers=headers)
    assert result.status_code == 409 and result.json()["detail"] == "request_id_reused"
