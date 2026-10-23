from __future__ import annotations

import copy
import json
from datetime import UTC, datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from museum_agent.api import TerminalRuntime, create_app
from museum_agent.contracts import ROOT, AgentError, validate
from museum_agent.runtime import ResponseOrchestrator, Supervisor
from museum_agent.tools import MuseumTools
from museum_context.gateway import ContextGateway
from museum_context.resolver import ContextResolver
from museum_context.store import MemoryContextStore
from museum_tool_gateway.gateway import Principal

OWNER = Principal(
    "terminal:t1",
    frozenset(
        {
            "context.read",
            "context.write",
            "terminal:t1",
            "agent.reply",
            "facility.read",
            "media.read",
            "conversation.stop",
            "device.show",
        }
    ),
)


class Catalog:
    def exhibit(self, entity_id):
        return {"entity_id": entity_id, "museum_id": "demo-museum", "gallery_id": "demo-gallery"}

    def aliases(self, label, museum_id):
        return []


class ContextClient:
    def __init__(self):
        self.gateway = ContextGateway(
            ContextResolver(
                MemoryContextStore(),
                Catalog(),
                {
                    "schema": "museum-terminal-registry/1.0",
                    "bindings": [
                        {
                            "terminal_id": "t1",
                            "museum_id": "demo-museum",
                            "gallery_id": "demo-gallery",
                            "space_id": "s1",
                            "version": 1,
                            "default_entity_id": None,
                        }
                    ],
                },
            )
        )
        self.snapshot = self.call("session.open", {"terminal_id": "t1"})
        self.snapshot = self.select("demo-exhibit-01", self.snapshot)

    def call(self, operation, payload):
        return self.gateway.execute(operation, payload, OWNER)

    def select(self, entity_id, snapshot):
        return self.call(
            "exhibit.select",
            {"session_id": snapshot["session_id"], "entity_id": entity_id, "expected_revision": snapshot["revision"]},
        )


class Knowledge:
    def __init__(self):
        self.state = "CONFIRMED"
        self.calls = []
        self.supported = True

    def call(self, operation, payload):
        self.calls.append((operation, payload))
        if operation == "exhibit.get":
            assert "identifier" in payload
            return Catalog().exhibit(payload["identifier"])
        if operation == "claim.verify":
            return {"status": self.state, "supported": self.supported}
        assert operation == "answer.plan"
        return {
            "schema": "museum-answer-plan/1.0",
            "question": payload["question"],
            "entity_id": payload["entity_id"],
            "focus": payload["predicate"],
            "direct_answer": "合成对象的材质为青铜。" if self.state == "CONFIRMED" else None,
            "facts": [{"predicate": payload["predicate"], "value": "青铜", "evidence_ids": ["a1"]}]
            if self.state == "CONFIRMED"
            else [],
            "evidence": {
                "status": self.state,
                "evidence_ids": ["a1"],
                "support_score": 1,
                "policy_version": "evidence-policy/0.1",
            },
            "fallback": None if self.state == "CONFIRMED" else "资料不足。",
            "max_duration_ms": 15000,
            "avoid_topics": [],
        }


class Sink:
    def __init__(self):
        self.calls = []

    def stop(self, session_id):
        self.calls.append(session_id)

    def show(self, media_id, session_id):
        self.calls.append((media_id, session_id))


@pytest.fixture
def runtime():
    context, knowledge, sink = ContextClient(), Knowledge(), Sink()
    registry = json.loads((ROOT / "config/museum-tools.demo.json").read_text())
    supervisor = Supervisor(context, knowledge, MuseumTools(registry, control=sink, device=sink))
    request = {
        "schema": "museum-agent-request/1.0",
        "request_id": "r1",
        "session_id": context.snapshot["session_id"],
        "context_snapshot_id": context.snapshot["snapshot_id"],
        "input": {"type": "text", "text": "它的材质是什么？", "language": "zh-CN"},
    }
    return supervisor, request, context, knowledge, sink


def test_confirmed_answer_and_input_snapshot_survive_switch(runtime):
    supervisor, request, context, knowledge, _ = runtime
    context.select("demo-exhibit-02", context.snapshot)
    result = supervisor.run(request, OWNER)
    assert result["status"] == "SUCCESS"
    assert result["evidence"]["status"] == "CONFIRMED"
    assert all(payload.get("entity_id", "demo-exhibit-01") == "demo-exhibit-01" for _, payload in knowledge.calls)
    validate("agent/response-plan.schema.json", result)


@pytest.mark.parametrize("state", ["PARTIAL", "INFERRED", "UNKNOWN", "CONFLICT"])
def test_nonconfirmed_never_speaks_fact(runtime, state):
    supervisor, request, _, knowledge, _ = runtime
    knowledge.state = state
    result = supervisor.run(request, OWNER)
    assert result["status"] == "NO_EVIDENCE"
    assert result["evidence"]["status"] == state
    assert "青铜" not in result["speech"]["segments"][0]["text"]
    assert not result["actions"]


def test_revoked_claim_not_cached(runtime):
    supervisor, request, _, knowledge, _ = runtime
    assert supervisor.run(request, OWNER)["status"] == "SUCCESS"
    knowledge.supported = False
    assert supervisor.run(request, OWNER)["status"] == "TOOL_FAILED"


@pytest.mark.parametrize(
    ("text", "skill", "status"),
    [
        ("这是什么？", "ExplainExhibit", "SUCCESS"),
        ("厕所在哪里？", "FacilityQuery", "PARTIAL_SUCCESS"),
        ("为什么它是这种材质？", "AnswerKnowledgeQuestion", "UNSUPPORTED"),
        ("给我看看它的照片", "ShowMedia", "NOT_ALLOWED"),
        ("天气怎么样", "Fallback", "UNSUPPORTED"),
        ("继续", "ConversationControl", "UNSUPPORTED"),
    ],
)
def test_routes(runtime, text, skill, status):
    supervisor, request, _, _, _ = runtime
    request["input"]["text"] = text
    result = supervisor.run(request, OWNER)
    assert (result["skill_id"], result["status"]) == (skill, status)


def test_stop_receipt_and_idempotency(runtime):
    supervisor, request, _, _, sink = runtime
    request["input"]["text"] = "停一下"
    first = supervisor.run(request, OWNER)
    assert first == supervisor.run(request, OWNER)
    assert len(sink.calls) == 1
    assert first["speech"]["segments"] == []
    request["input"]["text"] = "停止"
    with pytest.raises(AgentError, match="request_id_reused"):
        supervisor.run(request, OWNER)


def test_demo_media_denied_even_with_device_bound(runtime):
    supervisor, request, _, _, sink = runtime
    request["input"]["text"] = "给我看看它的照片"
    assert supervisor.run(request, OWNER)["status"] == "NOT_ALLOWED"
    assert not sink.calls


def test_facility_never_queries_knowledge(runtime):
    supervisor, request, _, knowledge, _ = runtime
    request["input"]["text"] = "厕所在哪里"
    assert "虚构" in supervisor.run(request, OWNER)["speech"]["segments"][0]["text"]
    assert not knowledge.calls


def test_low_confidence_and_partial_voice_do_not_execute(runtime):
    supervisor, request, _, _, sink = runtime
    request["input"].update(type="voice", text="停一下", asr_confidence=None, is_final=False)
    assert supervisor.run(request, OWNER)["status"] == "NEED_CLARIFICATION"
    assert not sink.calls


def test_owner_scope_and_api_auth(runtime):
    supervisor, request, _, _, _ = runtime
    with pytest.raises(AgentError, match="context_owner_mismatch"):
        supervisor.run(request, Principal("terminal:t2", OWNER.permissions))
    app = create_app({"t1": TerminalRuntime("test-key", OWNER, supervisor)})
    client = TestClient(app)
    assert client.post("/v1/respond", json=request).status_code == 401
    assert client.post("/v1/respond", json=request, headers={"Authorization": "Bearer test-key"}).status_code == 200


def test_orchestrator_rejects_device_command(runtime):
    supervisor, request, _, _, _ = runtime
    result = supervisor.result("Fallback", actions=[{"tool": "mqtt.publish"}])
    with pytest.raises(AgentError, match="invalid_action_receipt"):
        ResponseOrchestrator(supervisor.policy).compose(request, result)


def test_expired_input_cannot_use_live_selection(runtime):
    supervisor, request, context, _, _ = runtime
    old_call = context.call

    def call(operation, payload):
        result = old_call(operation, payload)
        if operation == "snapshot.get":
            result = copy.deepcopy(result)
            result["valid_until"] = (datetime.now(UTC) - timedelta(seconds=1)).isoformat()
        return result

    context.call = call
    assert supervisor.run(request, OWNER)["status"] == "NEED_CLARIFICATION"


def test_stop_cancels_real_realtime_pipeline(runtime):
    import asyncio

    from museum_agent.control import RealtimeControlSink
    from museum_realtime.runtime import RealtimeSession

    async def scenario():
        supervisor, request, _, _, _ = runtime
        events = []

        async def send(value):
            events.append(value)

        realtime = RealtimeSession(send)
        sink = RealtimeControlSink({request["session_id"]: (asyncio.get_running_loop(), realtime)})
        supervisor.tools.control = sink
        await realtime.handle("user.text", {"text": "合成实时测试"})
        async with asyncio.timeout(2):
            while not any(event["event"] == "speech.audio" for event in events):
                await asyncio.sleep(0.001)
        request["input"]["text"] = "停止"
        result = await asyncio.to_thread(supervisor.run, request, OWNER)
        boundary = len(events)
        await asyncio.sleep(0.05)
        assert result["status"] == "SUCCESS"
        assert any(event["event"] == "speech.cancelled" for event in events)
        assert not any(event["event"] == "speech.audio" for event in events[boundary:])
        assert realtime.turn_id is None
        assert realtime.metrics.report()["cancel_dispatch"]["p95_ms"] < 400
        await realtime.close()

    asyncio.run(scenario())


def test_historical_reference_expiry_without_context_mutation(runtime):
    _, request, context, _, _ = runtime
    resolver = context.gateway.resolver
    original = resolver.clock
    resolver.clock = lambda: original() + timedelta(seconds=301)
    result = context.call(
        "reference.resolve_snapshot",
        {"session_id": request["session_id"], "snapshot_id": request["context_snapshot_id"], "text": "它"},
    )
    assert result["status"] == "unknown"
    retained = context.call(
        "snapshot.get", {"session_id": request["session_id"], "snapshot_id": request["context_snapshot_id"]}
    )
    assert retained["exhibit"]["entity_id"] == "demo-exhibit-01"


def test_real_knowledge_gateway_and_review_revocation(runtime):
    import base64
    import io

    from docx import Document
    from museum_knowledge.database import make_engine, migrate
    from museum_knowledge.gateway import KnowledgeGateway

    supervisor, request, _, _, _ = runtime
    engine = make_engine("sqlite://")
    migrate(engine)
    gateway = KnowledgeGateway(engine)
    curator = Principal(
        "curator", frozenset({"knowledge.write", "knowledge.read", "knowledge.ingest", "evidence.curate"})
    )

    def write(operation, payload):
        return gateway.execute(operation, payload, curator)

    source = {
        "source_id": "s1",
        "title": "合成规则来源",
        "source_type": "catalog",
        "authority": "A1",
        "citation": "合成测试原文",
        "rights": "开发测试",
        "review_status": "approved",
        "version": 1,
    }
    entity = {
        "entity_id": "demo-exhibit-01",
        "name": "合成对象",
        "entity_type": "exhibit",
        "aliases": [],
        "source_ids": ["s1"],
    }
    write("source.create", {"payload": source})
    write("entity.create", {"payload": entity})
    write(
        "exhibit.create",
        {
            "payload": {
                "entity_id": entity["entity_id"],
                "museum_id": "demo-museum",
                "gallery_id": "demo-gallery",
                "inventory_number": "synthetic-1",
                "period": "合成",
                "materials": ["青铜"],
                "description": "合成规则测试",
                "source_ids": ["s1"],
            }
        },
    )
    document = Document()
    document.add_paragraph("合成对象的材质为青铜。")
    stream = io.BytesIO()
    document.save(stream)
    write(
        "document.ingest",
        {
            "source_id": "s1",
            "filename": "synthetic.docx",
            "content_base64": base64.b64encode(stream.getvalue()).decode(),
        },
    )
    chunk = write("source.chunks", {"source_id": "s1"})[0]
    write("chunk.bind", {"chunk_id": chunk["chunk_id"], "entity_ids": [entity["entity_id"]]})
    write(
        "assertion.create",
        {
            "payload": {
                "assertion_id": "a1",
                "entity_id": entity["entity_id"],
                "predicate": "material",
                "value": "青铜",
                "source_id": "s1",
                "source_version": 1,
                "chunk_id": chunk["chunk_id"],
                "quote": chunk["text"],
                "relation": "direct",
                "review_status": "approved",
            }
        },
    )

    class Client:
        def call(self, operation, payload):
            return gateway.execute(operation, payload, curator)

    supervisor.knowledge = Client()
    try:
        result = supervisor.run(request, OWNER)
        assert result["status"] == "SUCCESS"
        assert "青铜" in result["speech"]["segments"][0]["text"]
        write("assertion.review", {"assertion_id": "a1", "review_status": "rejected"})
        assert supervisor.run(request, OWNER)["status"] == "NO_EVIDENCE"
    finally:
        engine.dispose()


def test_http_gateway_only_business_endpoint():
    import httpx
    from museum_agent.clients import HTTPBusinessGateway

    requests = []

    def handler(request):
        requests.append(request)
        return httpx.Response(200, json={"data": {"status": "ok"}})

    client = HTTPBusinessGateway("http://knowledge.test", "read-test", transport=httpx.MockTransport(handler))
    assert client.call("answer.plan", {"entity_id": "e1"}) == {"status": "ok"}
    assert requests[0].url.path == "/v1/tools/answer.plan"
    assert requests[0].headers["Authorization"] == "Bearer read-test"
    client.close()


def test_registry_rejects_duplicates(runtime):
    supervisor, _, _, _, _ = runtime
    registry = copy.deepcopy(supervisor.tools.registry)
    registry["media"].append(copy.deepcopy(registry["media"][0]))
    with pytest.raises(AgentError, match="duplicate_registry_id"):
        MuseumTools(registry)


def test_cleared_media_executes_once(runtime):
    supervisor, request, _, _, sink = runtime
    supervisor.tools.registry["demo"] = False
    supervisor.tools.registry["media"][0]["rights"] = "cleared"
    request["input"]["text"] = "给我看看它的照片"
    first = supervisor.run(request, OWNER)
    assert first["status"] == "SUCCESS"
    assert first == supervisor.run(request, OWNER)
    assert len(sink.calls) == 1


def test_stop_without_bound_sink_never_claims_success(runtime):
    supervisor, request, _, _, _ = runtime
    supervisor.tools.control = None
    request["input"]["text"] = "停止"
    result = supervisor.run(request, OWNER)
    assert result["status"] == "TOOL_FAILED"
    assert not result["actions"]


@pytest.mark.parametrize(
    "question", ["不是问年代，我问的是材质。", "不是问厕所，我问它的材质。", "我问的是材质，不是年代。"]
)
def test_explicit_topic_correction_keeps_canonical_entity(runtime, question):
    supervisor, request, context, knowledge, _ = runtime
    before = context.call("context.get", {"session_id": request["session_id"]})
    request["input"]["text"] = question
    result = supervisor.run(request, OWNER)
    assert result["status"] == "SUCCESS"
    assert result["skill_id"] == "AnswerKnowledgeQuestion"
    assert all(payload.get("predicate", "material") == "material" for _, payload in knowledge.calls)
    assert context.call("context.get", {"session_id": request["session_id"]}) == before


@pytest.mark.parametrize("question", ["不是这个", "不是问这个，我问另一个的材质。", "不是问这个，我问展品二的材质。"])
def test_ambiguous_correction_does_not_retarget(runtime, question):
    supervisor, request, _, knowledge, _ = runtime
    request["input"]["text"] = question
    result = supervisor.run(request, OWNER)
    assert result["status"] == "NEED_CLARIFICATION"
    assert not knowledge.calls


@pytest.mark.parametrize("duration", [0, True, 30001, "1000"])
def test_caller_cannot_override_duration_bounds(runtime, duration):
    supervisor, request, _, _, _ = runtime
    request["constraints"] = {"max_duration_ms": duration}
    with pytest.raises(AgentError, match="unsupported_constraints"):
        supervisor.run(request, OWNER)


def test_response_can_request_short_duration(runtime):
    supervisor, request, _, _, _ = runtime
    request["constraints"] = {"max_duration_ms": 1000}
    response = supervisor.run(request, OWNER)
    assert response["status"] == "NEED_CLARIFICATION"
    assert len("".join(s["text"] for s in response["speech"]["segments"])) <= 4


def test_wrong_premise_response_is_verified_fact_only(runtime):
    supervisor, request, _, _, _ = runtime
    request["input"]["text"] = "它的材质是黄金吗？"
    response = supervisor.run(request, OWNER)
    assert response["status"] == "SUCCESS"
    assert response["speech"]["segments"][0]["text"] == "资料中核实的材质是青铜。"
    assert not response["actions"]


@pytest.mark.parametrize("question", ["不是这个。", "天气怎么样？", "不是问材质。"])
def test_short_budget_also_bounds_clarification_and_fallback(runtime, question):
    supervisor, request, _, knowledge, _ = runtime
    request["constraints"] = {"max_duration_ms": 1000}
    request["input"]["text"] = question
    response = supervisor.run(request, OWNER)
    assert response["status"] == "NEED_CLARIFICATION"
    assert len("".join(s["text"] for s in response["speech"]["segments"])) <= 4
    assert not knowledge.calls


def test_api_returns_frozen_response_and_separate_interaction_contract(runtime):
    supervisor, request, _, _, _ = runtime
    client = TestClient(create_app({"t1": TerminalRuntime("test-key", OWNER, supervisor)}))
    result = client.post("/v1/respond", json=request, headers={"Authorization": "Bearer test-key"})
    assert result.status_code == 200
    value = result.json()
    validate("agent/response-plan.schema.json", value["data"])
    validate("legacy/interaction-plan-3d.schema.json", value["interaction"])
    assert value["interaction"]["response_id"] == value["data"]["response_id"]
    assert value["interaction"]["cancel_on_interrupt"] is True
    assert value["interaction"]["cues"][0]["gesture"] == "explain"


def test_api_repeated_stop_never_replays_motion(runtime):
    supervisor, request, _, _, sink = runtime
    request["input"]["text"] = "停止"
    client = TestClient(create_app({"t1": TerminalRuntime("test-key", OWNER, supervisor)}))
    first = client.post("/v1/respond", json=request, headers={"Authorization": "Bearer test-key"}).json()
    again = client.post("/v1/respond", json=request, headers={"Authorization": "Bearer test-key"}).json()
    assert first == again
    assert first["interaction"]["stop_requested"] is True
    assert not first["interaction"]["cues"] and not first["interaction"]["subtitles"]
    assert len(sink.calls) == 1


def test_api_opt_in_ux_records_once_without_private_text(runtime):
    from museum_agent.analytics import EventJournal, ResponseRecorder, analyze

    supervisor, request, _, _, _ = runtime
    journal = EventJournal()
    recorder = ResponseRecorder(journal)
    client = TestClient(create_app({"t1": TerminalRuntime("test-key", OWNER, supervisor)}, recorder=recorder))
    assert client.post("/v1/respond", json=request).status_code == 401
    assert journal.snapshot() == []
    for _ in range(2):
        assert client.post("/v1/respond", json=request, headers={"Authorization": "Bearer test-key"}).status_code == 200
    report = analyze(journal.snapshot())
    assert report["event_count"] == 3
    assert report["latency"]["agent_response"]["count"] == 1
    assert report["conversation"]["open_sessions"] == 1
    assert "tts_first_audio" not in report["latency"]
    assert request["input"]["text"] not in json.dumps(journal.snapshot(), ensure_ascii=False)


def test_full_ux_journal_does_not_break_api_response(runtime):
    from museum_agent.analytics import EventJournal, ResponseRecorder

    supervisor, request, _, _, _ = runtime
    journal = EventJournal(1)
    recorder = ResponseRecorder(journal)
    client = TestClient(create_app({"t1": TerminalRuntime("test-key", OWNER, supervisor)}, recorder=recorder))
    assert client.post("/v1/respond", json=request, headers={"Authorization": "Bearer test-key"}).status_code == 200
    assert recorder.dropped_turns == 1
    assert journal.snapshot() == []


def wire_request(runtime):
    _, request, context, _, _ = runtime
    snapshot = context.call("context.get", {"session_id": request["session_id"]})
    return {
        "request_id": "wire-r1",
        "trace_id": "wire-trace-1",
        "turn_id": 7,
        "session_id": snapshot["session_id"],
        "query": {"text": "这件展品是什么材质？", "is_final": True, "language": "zh-CN"},
        "context": {"space_id": "s1", "current_exhibit_id": "demo-exhibit-01", "history_turns": 0},
        "mode": "respond",
    }


def test_canonical_bridge_uses_resolver_and_emits_only_video_fields(runtime):
    from museum_agent.canonical import validate_canonical
    from museum_agent.canonical_bridge import CanonicalAgentBridge, video_interaction_plan

    supervisor, _, context, knowledge, sink = runtime
    request = wire_request(runtime)
    before = context.call("context.get", {"session_id": request["session_id"]})
    response = CanonicalAgentBridge(supervisor).respond(request, OWNER)
    validate_canonical("agent-response", response)
    assert response["status"] == "ok" and response["evidence_refs"] == ["a1"]
    assert response["request_id"] == request["request_id"]
    assert response["trace_id"] == request["trace_id"]
    assert response["turn_id"] == 7
    assert response["speech_plan"]["segments"][0]["segment_id"] == "SEG-01"
    assert response["avatar_plan"]["clip_id"] is None
    plan = video_interaction_plan(response, interaction_id="INT-007")
    assert plan["avatar"]["clips"] == [] and plan["timing"] == []
    assert plan["speech"]["segments"] == response["speech_plan"]["segments"]
    assert context.call("context.get", {"session_id": request["session_id"]}) == before
    assert knowledge.calls and not sink.calls


@pytest.mark.parametrize(
    "field,value",
    [
        ("space_id", "foreign-space"),
        ("current_exhibit_id", "foreign-exhibit"),
        ("visitor_type", "child"),
        ("history_turns", 9),
    ],
)
def test_canonical_bridge_never_promotes_client_context(runtime, field, value):
    from museum_agent.canonical_bridge import CanonicalAgentBridge

    supervisor, _, _, knowledge, sink = runtime
    request = wire_request(runtime)
    request["context"][field] = value
    with pytest.raises(AgentError, match="wire_context_mismatch"):
        CanonicalAgentBridge(supervisor).respond(request, OWNER)
    assert not knowledge.calls and not sink.calls


def test_canonical_bridge_rejects_context_change_before_response(runtime):
    from museum_agent.canonical_bridge import CanonicalAgentBridge

    supervisor, _, context, knowledge, _ = runtime
    request = wire_request(runtime)
    context.select("demo-exhibit-02", context.snapshot)
    with pytest.raises(AgentError, match="wire_context_mismatch"):
        CanonicalAgentBridge(supervisor).respond(request, OWNER)
    assert not knowledge.calls


@pytest.mark.parametrize("text", ["停一下", "给我看看这件展品的照片"])
def test_canonical_bridge_blocks_device_and_control_before_dispatch(runtime, text):
    from museum_agent.canonical_bridge import CanonicalAgentBridge

    supervisor, _, _, knowledge, sink = runtime
    request = wire_request(runtime)
    request["query"]["text"] = text
    with pytest.raises(AgentError, match="wire_action_not_supported"):
        CanonicalAgentBridge(supervisor).respond(request, OWNER)
    assert not knowledge.calls and not sink.calls


def test_canonical_bridge_requires_permission_and_terminal_owner(runtime):
    from museum_agent.canonical_bridge import CanonicalAgentBridge

    bridge = CanonicalAgentBridge(runtime[0])
    request = wire_request(runtime)
    with pytest.raises(AgentError, match="agent_not_allowed"):
        bridge.respond(request, Principal(OWNER.subject, frozenset()))
    with pytest.raises(AgentError, match="context_owner_mismatch"):
        bridge.respond(request, Principal("terminal:t2", OWNER.permissions))


@pytest.mark.parametrize("state", ["PARTIAL", "INFERRED", "UNKNOWN", "CONFLICT"])
def test_canonical_bridge_preserves_evidence_gate(runtime, state):
    from museum_agent.canonical_bridge import CanonicalAgentBridge

    runtime[3].state = state
    response = CanonicalAgentBridge(runtime[0]).respond(wire_request(runtime), OWNER)
    assert response["status"] == "unknown" and response["evidence_refs"] == []


def test_canonical_bridge_rechecks_evidence_on_repeat(runtime):
    from museum_agent.canonical_bridge import CanonicalAgentBridge

    bridge, request = CanonicalAgentBridge(runtime[0]), wire_request(runtime)
    assert bridge.respond(request, OWNER)["status"] == "ok"
    runtime[3].supported = False
    assert bridge.respond(request, OWNER)["status"] == "error"


@pytest.mark.parametrize("mode", ["proactive_welcome", "clarify", "recover"])
def test_canonical_bridge_does_not_silently_reinterpret_mode(runtime, mode):
    from museum_agent.canonical_bridge import CanonicalAgentBridge

    request = wire_request(runtime)
    request["mode"] = mode
    with pytest.raises(AgentError, match="unsupported_wire_mode_or_partial_query"):
        CanonicalAgentBridge(runtime[0]).respond(request, OWNER)


@pytest.mark.parametrize("duration", [0, 999, 30001, True])
def test_canonical_bridge_rejects_unsupported_budget(runtime, duration):
    from museum_agent.canonical_bridge import CanonicalAgentBridge

    request = wire_request(runtime)
    request["budget_ms"] = {"total_target_ms": duration}
    with pytest.raises(AgentError):
        CanonicalAgentBridge(runtime[0]).respond(request, OWNER)
    assert not runtime[3].calls


def test_canonical_bridge_partial_query_is_not_promoted_to_final(runtime):
    from museum_agent.canonical_bridge import CanonicalAgentBridge

    request = wire_request(runtime)
    request["query"]["is_final"] = False
    with pytest.raises(AgentError, match="unsupported_wire_mode_or_partial_query"):
        CanonicalAgentBridge(runtime[0]).respond(request, OWNER)


def test_canonical_bridge_empty_context_uses_server_snapshot(runtime, monkeypatch):
    from museum_agent.canonical_bridge import CanonicalAgentBridge

    supervisor, _, context, _, _ = runtime
    request = wire_request(runtime)
    request["context"] = {}
    original = supervisor.run
    captured = []

    def run(internal, principal):
        captured.append((copy.deepcopy(internal), principal))
        return original(internal, principal)

    monkeypatch.setattr(supervisor, "run", run)
    CanonicalAgentBridge(supervisor).respond(request, OWNER)
    internal, principal = captured[0]
    assert internal["context_snapshot_id"] == context.snapshot["snapshot_id"]
    assert internal["input"]["type"] == "text" and "asr_confidence" not in internal["input"]
    assert not principal.permissions.intersection({"device.show", "conversation.stop", "context.write"})


def test_canonical_bridge_expired_snapshot_rejected_before_skills(runtime, monkeypatch):
    from museum_agent.canonical_bridge import CanonicalAgentBridge

    request = wire_request(runtime)
    original = runtime[2].call

    def call(operation, payload):
        value = original(operation, payload)
        if operation == "context.get":
            value["valid_until"] = (datetime.now(UTC) - timedelta(seconds=1)).isoformat()
        return value

    monkeypatch.setattr(runtime[2], "call", call)
    with pytest.raises(AgentError, match="wire_context_expired"):
        CanonicalAgentBridge(runtime[0]).respond(request, OWNER)
    assert not runtime[3].calls


def test_video_director_requires_approved_clips(runtime):
    from museum_agent.canonical_bridge import CanonicalAgentBridge, video_interaction_plan

    response = CanonicalAgentBridge(runtime[0]).respond(wire_request(runtime), OWNER)
    response["avatar_plan"]["clip_id"] = "unreviewed-clip"
    with pytest.raises(AgentError, match="wire_clip_catalogue_required"):
        video_interaction_plan(response, interaction_id="INT-007")


def wire_event(runtime):
    request = wire_request(runtime)
    return {
        "event_id": "EVT-12345678-0001",
        "trace_id": request["trace_id"],
        "session_id": request["session_id"],
        "turn_id": request["turn_id"],
        "seq": 12,
        "type": "agent.request",
        "ts": datetime.now(UTC).isoformat(),
        "source": "system",
        "payload": request,
    }


def test_canonical_http_is_opt_in_and_preserves_coordinator_sequence(runtime):
    from museum_agent.canonical import validate_canonical

    terminals = {"t1": TerminalRuntime("test-key", OWNER, runtime[0])}
    event = wire_event(runtime)
    assert TestClient(create_app(terminals)).post("/v2/agent-events", json=event).status_code == 404
    client = TestClient(create_app(terminals, enable_canonical=True))
    result = client.post(
        "/v2/agent-events",
        json=event,
        headers={"Authorization": "Bearer test-key", "X-Response-Seq": "13"},
    )
    assert result.status_code == 200, result.text
    envelope = result.json()
    validate_canonical("event-envelope", envelope)
    validate_canonical("agent-response", envelope["payload"])
    assert envelope["seq"] == 13 and envelope["type"] == "agent.response" and envelope["source"] == "agent"
    assert all(envelope[key] == event[key] for key in ("trace_id", "session_id", "turn_id"))
    assert envelope["payload"]["status"] == "ok"
    assert not runtime[4].calls


@pytest.mark.parametrize("token", [None, "Bearer wrong", "Basic test-key", "Bearer 非法凭据"])
def test_canonical_http_authentication_precedes_context_access(runtime, token):
    client = TestClient(create_app({"t1": TerminalRuntime("test-key", OWNER, runtime[0])}, enable_canonical=True))
    # ASGI headers can carry UTF-8 bytes even though httpx's str headers are ASCII-only.
    headers = {b"authorization": token.encode("utf-8")} if token else {}
    result = client.post("/v2/agent-events", json=wire_event(runtime), headers=headers)
    assert result.status_code == 401
    assert not runtime[3].calls


@pytest.mark.parametrize("field,value", [("trace_id", "foreign"), ("session_id", "foreign"), ("turn_id", 8)])
def test_canonical_http_rejects_envelope_payload_mismatch(runtime, field, value):
    client = TestClient(create_app({"t1": TerminalRuntime("test-key", OWNER, runtime[0])}, enable_canonical=True))
    event = wire_event(runtime)
    event[field] = value
    result = client.post(
        "/v2/agent-events",
        json=event,
        headers={"Authorization": "Bearer test-key", "X-Response-Seq": "13"},
    )
    assert result.status_code == 422 and result.json()["detail"] == "wire_envelope_mismatch"
    assert not runtime[3].calls


@pytest.mark.parametrize("sequence", [None, "12", "14", "-1"])
def test_canonical_http_requires_reserved_reply_slot(runtime, sequence):
    client = TestClient(create_app({"t1": TerminalRuntime("test-key", OWNER, runtime[0])}, enable_canonical=True))
    headers = {"Authorization": "Bearer test-key"}
    if sequence is not None:
        headers["X-Response-Seq"] = sequence
    result = client.post("/v2/agent-events", json=wire_event(runtime), headers=headers)
    assert result.status_code == 422 and result.json()["detail"] == "wire_response_sequence_required"
    assert not runtime[3].calls


def test_canonical_real_loopback_http_transport(runtime):
    import socket
    import threading
    import time

    import httpx
    import uvicorn
    from museum_agent.canonical import validate_canonical

    app = create_app({"t1": TerminalRuntime("loopback-only-key", OWNER, runtime[0])}, enable_canonical=True)
    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    server = uvicorn.Server(uvicorn.Config(app, log_level="error", lifespan="off"))
    thread = threading.Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
    thread.start()
    try:
        deadline = time.monotonic() + 5
        while not server.started and thread.is_alive() and time.monotonic() < deadline:
            time.sleep(0.005)
        assert server.started
        with httpx.Client(
            base_url=f"http://127.0.0.1:{listener.getsockname()[1]}", timeout=5, trust_env=False
        ) as client:
            event = wire_event(runtime)
            assert client.post("/v2/agent-events", json=event).status_code == 401
            result = client.post(
                "/v2/agent-events",
                json=event,
                headers={"Authorization": "Bearer loopback-only-key", "X-Response-Seq": "13"},
            )
            assert result.status_code == 200
            validate_canonical("event-envelope", result.json())
            validate_canonical("agent-response", result.json()["payload"])
            assert result.json()["payload"]["evidence_refs"] == ["a1"]
    finally:
        server.should_exit = True
        thread.join(timeout=5)
        listener.close()
    assert not thread.is_alive()


@pytest.mark.parametrize("field,value", [("type", "avatar.command"), ("source", "client")])
def test_canonical_http_does_not_accept_arbitrary_events(runtime, field, value):
    client = TestClient(create_app({"t1": TerminalRuntime("test-key", OWNER, runtime[0])}, enable_canonical=True))
    event = wire_event(runtime)
    event[field] = value
    result = client.post(
        "/v2/agent-events",
        json=event,
        headers={"Authorization": "Bearer test-key", "X-Response-Seq": "13"},
    )
    assert result.status_code == 422 and result.json()["detail"] == "unsupported_wire_event"
    assert not runtime[3].calls


@pytest.mark.parametrize("mode", [None, "0", "1"])
def test_standard_agent_entrypoint_wires_canonical_route_and_read_permission(runtime, monkeypatch, mode):
    from museum_agent import __main__ as entry

    _, _, context, knowledge, sink = runtime
    closed = []
    assembled = {}

    class Gateway:
        def __init__(self, base_url, key):
            self.name = "context" if base_url == "http://127.0.0.1:8102" else "knowledge"
            self.delegate = context if self.name == "context" else knowledge

        def call(self, operation, payload):
            return self.delegate.call(operation, payload)

        def close(self):
            closed.append(self.name)

    for key in ("EXHIBITION_DATABASE_URL", "AGENT_DISPLAY_BINDINGS", "AGENT_SPATIAL_BINDINGS", "AGENT_TOOLS_REGISTRY"):
        monkeypatch.delenv(key, raising=False)
    if mode is None:
        monkeypatch.delenv("AGENT_ENABLE_CANONICAL", raising=False)
    else:
        monkeypatch.setenv("AGENT_ENABLE_CANONICAL", mode)
    monkeypatch.setenv("AGENT_TERMINAL_KEYS", '{"t1":"entry-test-key"}')
    monkeypatch.setenv("CONTEXT_TERMINAL_KEYS", '{"t1":"context-test-key"}')
    monkeypatch.setenv("CONTEXT_BASE_URL", "http://127.0.0.1:8102")
    monkeypatch.setenv("KNOWLEDGE_BASE_URL", "http://127.0.0.1:8103")
    monkeypatch.setenv("KNOWLEDGE_READ_API_KEY", "knowledge-test-key")
    monkeypatch.setattr(entry, "HTTPBusinessGateway", Gateway)
    original_create_app = entry.create_app

    def assemble(terminals, **kwargs):
        assembled.update(terminals)
        return original_create_app(terminals, **kwargs)

    def serve(app, **kwargs):
        assert kwargs["host"] == "127.0.0.1"
        with TestClient(app) as client:
            event = wire_event(runtime)
            if mode != "1":
                assert client.post("/v2/agent-events", json=event).status_code == 404
                return
            assert client.post("/v2/agent-events", json=event).status_code == 401
            headers = {"Authorization": "Bearer entry-test-key", "X-Response-Seq": "13"}
            response = client.post("/v2/agent-events", json=event, headers=headers)
            assert response.status_code == 200, response.text
            value = response.json()
            assert value["seq"] == 13 and value["payload"]["status"] == "ok"
            assert "青铜" in value["payload"]["speech_plan"]["segments"][0]["text"]
            forged = copy.deepcopy(event)
            forged["payload"]["context"]["current_exhibit_id"] = "untrusted-exhibit"
            assert client.post("/v2/agent-events", json=forged, headers=headers).status_code == 409
            unsupported = copy.deepcopy(event)
            unsupported["payload"]["mode"] = "proactive_welcome"
            assert client.post("/v2/agent-events", json=unsupported, headers=headers).status_code == 422
            media = copy.deepcopy(event)
            media["payload"]["query"]["text"] = "给我看看它的照片"
            denied = client.post("/v2/agent-events", json=media, headers=headers)
            assert denied.status_code == 403

    monkeypatch.setattr(entry, "create_app", assemble)
    monkeypatch.setattr(entry.uvicorn, "run", serve)
    entry.main()
    permissions = assembled["t1"].principal.permissions
    assert ("context.read" in permissions) == (mode == "1")
    assert "context.write" not in permissions and "device.show" not in permissions
    assert sorted(closed) == ["context", "knowledge"]
    assert not sink.calls


@pytest.mark.parametrize("value", ["true", "false", "yes", "", "2", "1 "])
def test_agent_entrypoint_rejects_ambiguous_canonical_switch_before_constructing_clients(monkeypatch, value):
    from museum_agent import __main__ as entry

    monkeypatch.setenv("AGENT_ENABLE_CANONICAL", value)
    monkeypatch.delenv("AGENT_TERMINAL_KEYS", raising=False)
    with pytest.raises(ValueError, match="AGENT_ENABLE_CANONICAL must be 0 or 1"):
        entry.main()


def test_pilot_session_helper_uses_resolver_open_and_select_with_revision_without_exporting_history(runtime):
    from museum_agent.session import prepare_session

    _, _, context, _, _ = runtime
    report = prepare_session(context, "t1", exhibit_id="demo-exhibit-02")
    assert report["ready"] and report["exhibit_id"] == "demo-exhibit-02"
    snapshot = context.call("context.get", {"session_id": report["session_id"]})
    assert report["revision"] == snapshot["revision"] and snapshot["exhibit"]["entity_id"] == "demo-exhibit-02"
    assert "conversation" not in report and "snapshot_id" not in report
    selected = prepare_session(context, "t1", session_id=report["session_id"], exhibit_id="demo-exhibit-01")
    assert selected["session_id"] == report["session_id"] and selected["revision"] > report["revision"]
    with pytest.raises(AgentError, match="pilot_session_owner_mismatch"):
        prepare_session(context, "t2", session_id=report["session_id"])


def test_pilot_session_helper_does_not_invent_current_exhibit_or_retry_rejected_selection(runtime):
    from museum_agent.session import prepare_session

    _, _, context, _, _ = runtime
    report = prepare_session(context, "t1")
    assert report["ready"] is False and report["exhibit_id"] is None
    calls = []

    class Denied:
        def call(self, operation, payload):
            calls.append(operation)
            if operation == "exhibit.select":
                raise AgentError("private-upstream-error")
            return context.call(operation, payload)

    with pytest.raises(AgentError):
        prepare_session(Denied(), "t1", session_id=report["session_id"], exhibit_id="unknown")
    assert calls == ["context.get", "exhibit.select"]
    assert context.call("context.get", {"session_id": report["session_id"]})["exhibit"]["entity_id"] is None


def test_pilot_session_cli_keeps_credentials_in_gateway_and_sanitizes_failures(runtime):
    import io

    from museum_agent.session import run

    _, _, context, _, _ = runtime
    closed = []

    class Gateway:
        def __init__(self, base_url, key):
            assert key == "private-context-key"

        def call(self, operation, payload):
            return context.call(operation, payload)

        def close(self):
            closed.append(True)

    env = {"CONTEXT_BASE_URL": "http://127.0.0.1:8102", "CONTEXT_TERMINAL_KEYS": '{"t1":"private-context-key"}'}
    output = io.StringIO()
    assert (
        run(["--terminal-id", "t1", "--exhibit-id", "demo-exhibit-01"], env=env, output=output, gateway_factory=Gateway)
        == 0
    )
    assert json.loads(output.getvalue())["ready"] is True
    assert "private-context-key" not in output.getvalue() and closed == [True]
    for origin in (
        "http://external.test",
        "https://user:pass@example.test",
        "https://example.test/?key=private",
        "https://example.test:bad",
        "http://127.0.0.1:0",
    ):
        result = io.StringIO()
        assert (
            run(
                ["--terminal-id", "t1"], env={**env, "CONTEXT_BASE_URL": origin}, output=result, gateway_factory=Gateway
            )
            == 1
        )
        assert "private" not in result.getvalue() and origin not in result.getvalue()
    output = io.StringIO()
    assert run(["--terminal-id", "unknown"], env=env, output=output, gateway_factory=Gateway) == 1
    assert json.loads(output.getvalue())["error"] == "pilot_session_failed"
