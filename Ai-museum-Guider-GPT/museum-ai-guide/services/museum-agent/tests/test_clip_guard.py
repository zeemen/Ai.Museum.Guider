"""Interaction 出口 clip 红线的守卫测试（§9 #25 第二批）。

三层防线各自独立验证：
1. 出口守卫 `assert_plan_has_no_clips`（api.py /v1/respond 出口处调用）
2. legacy schema 结构防线（cue 字段闭集 + schema 未放开的 tripwire）
3. canonical 2D 计划（respond_with_plan：clips 恒空、素材引用来源注入即拒）
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from museum_agent.api import TerminalRuntime, create_app
from museum_agent.canonical import validate_canonical
from museum_agent.canonical_bridge import CanonicalAgentBridge
from museum_agent.clip_guard import CLIP_SEMANTIC_FIELDS, assert_plan_has_no_clips
from museum_agent.contracts import SCHEMAS, AgentError

from test_agent import OWNER, runtime, wire_request  # noqa: F401  pytest fixture 经导入生效


def test_guard_passes_real_legacy_plan_and_rejects_injected_clip(runtime):
    supervisor, request, _, _, _ = runtime
    plan = supervisor.orchestrator.interaction.plan(supervisor.run(request, OWNER))
    assert plan["cues"], "fixture plan should carry gesture cues"
    assert_plan_has_no_clips(plan)
    for field in sorted(CLIP_SEMANTIC_FIELDS)[:3]:
        poisoned = {"cues": [dict(plan["cues"][0], **{field: "CLIP-001"})]}
        with pytest.raises(AgentError) as exc:
            assert_plan_has_no_clips(poisoned)
        assert exc.value.code == "interaction_clip_forbidden" and exc.value.status == 409


def test_guard_rejects_top_level_and_nested_clip_keys():
    for value in ({"clips": []}, {"speech_markup": {"value": {"clip_url": "x"}}}, [{"gesture_clip": "g"}]):
        with pytest.raises(AgentError) as exc:
            assert_plan_has_no_clips(value)
        assert exc.value.code == "interaction_clip_forbidden"


def test_legacy_schema_tripwire_never_opens_clip_fields():
    """若未来有人往 legacy schema 加 clip 语义字段，本测试先红——出口守卫不是唯一防线。"""
    schema = SCHEMAS["legacy/interaction-plan-3d.schema.json"]
    cue_properties = schema["properties"]["cues"]["items"]["properties"]
    assert not CLIP_SEMANTIC_FIELDS.intersection(cue_properties)
    assert not CLIP_SEMANTIC_FIELDS.intersection(schema["properties"])
    assert schema["additionalProperties"] is False


def test_v1_endpoint_enforces_clip_red_line(runtime, monkeypatch):
    """模拟 schema 未来放开 clip 字段的场景：schema 检查被绕过时，出口守卫必须兜底。"""
    supervisor, request, _, _, _ = runtime
    monkeypatch.setattr("museum_agent.api.validate", lambda *_: None)
    original = supervisor.orchestrator.interaction.plan

    def poisoned_plan(response):
        plan = original(response)
        return {**plan, "cues": [dict(plan["cues"][0], clip_id="CLIP-001")]}

    supervisor.orchestrator.interaction.plan = poisoned_plan
    client = TestClient(create_app({"t1": TerminalRuntime("test-key", OWNER, supervisor)}))
    result = client.post("/v1/respond", json=request, headers={"Authorization": "Bearer test-key"})
    assert result.status_code == 409
    assert result.json()["detail"] == "interaction_clip_forbidden"


def test_respond_with_plan_serves_canonical_2d_plan(runtime):
    supervisor, _, _, _, _ = runtime
    served = CanonicalAgentBridge(supervisor).respond_with_plan(
        wire_request(runtime), OWNER, interaction_id="INT-001"
    )
    response, plan = served["response"], served["interaction_plan"]
    validate_canonical("agent-response", response)
    validate_canonical("interaction-plan", plan)
    assert plan["avatar"]["clips"] == [] and plan["timing"] == []
    assert plan["trace_id"] == response["trace_id"] and plan["turn_id"] == response["turn_id"]
    assert plan["speech"]["segments"] == response["speech_plan"]["segments"]


def test_respond_with_plan_rejects_any_clip_source(runtime):
    supervisor, _, _, _, _ = runtime
    request = wire_request(runtime)
    bridge = CanonicalAgentBridge(supervisor)
    original = bridge.respond

    def poisoned_respond(inner_request, principal):
        response = original(inner_request, principal)
        response["avatar_plan"]["clip_id"] = "CLIP-009"
        return response

    bridge.respond = poisoned_respond
    with pytest.raises(AgentError) as exc:
        bridge.respond_with_plan(request, OWNER, interaction_id="INT-002")
    assert exc.value.code == "wire_clip_catalogue_required"
