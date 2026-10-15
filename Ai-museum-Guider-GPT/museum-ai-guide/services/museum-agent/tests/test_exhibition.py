from __future__ import annotations

import copy
import hashlib
import json
from datetime import UTC, datetime

import httpx
import pytest
from fastapi.testclient import TestClient
from museum_agent.api import TerminalRuntime, create_app
from museum_agent.contracts import ROOT
from museum_agent.devices import HTTPDeviceSink, create_device_app
from museum_agent.interaction import InteractionDirector
from museum_agent.runtime import Supervisor
from museum_agent.tools import MuseumTools
from museum_tool_gateway.exhibition import ExhibitionGateway, MemoryCatalogueStore, SQLCatalogueStore, migrate
from museum_tool_gateway.gateway import Principal, ToolError
from sqlalchemy import create_engine
from test_agent import OWNER, ContextClient, Knowledge

CURATOR = Principal("local-curator", frozenset({"exhibition.curate"}))
VISITOR = Principal(OWNER.subject, OWNER.permissions | {"exhibition.read"})
SCOPE = {"museum_id": "demo-museum", "gallery_id": "demo-gallery"}


def catalogue():
    value = json.loads((ROOT / "config/exhibition.demo.json").read_text())
    value["terminals"][0]["terminal_id"] = "t1"
    return value


@pytest.fixture
def exhibition():
    return ExhibitionGateway(MemoryCatalogueStore(catalogue()), clock=lambda: datetime(2026, 10, 14, tzinfo=UTC))


def call(gateway, operation, **payload):
    return gateway.execute(operation, {**SCOPE, **payload}, VISITOR)


def test_poi_resolution_scope_and_alias(exhibition):
    assert call(exhibition, "poi.resolve", text="厕所怎么走")["items"][0]["poi_id"] == "restroom"
    assert call(exhibition, "poi.resolve", text="别厅")["status"] == "unknown"
    assert call(exhibition, "poi.resolve", text="未知位置")["status"] == "unknown"
    assert call(exhibition, "poi.resolve", text="展品一和展品二")["status"] == "ambiguous"


def test_route_uses_shortest_approved_path(exhibition):
    result = call(exhibition, "route.plan", terminal_id="t1", to_poi_id="e3", accessible_only=False)
    assert result["status"] == "found"
    assert result["distance_m"] == 10
    assert [edge["edge_id"] for edge in result["steps"]] == ["r3", "r5"]
    assert result["demo"] is True


def test_route_unreachable_and_accessibility_filter(exhibition):
    registry = catalogue()
    registry["edges"][0]["accessible"] = False
    exhibition.execute("catalogue.publish", {"registry": registry, "expected_revision": 1}, CURATOR)
    assert (
        call(exhibition, "route.plan", terminal_id="t1", to_poi_id="restroom", accessible_only=True)["status"]
        == "unreachable"
    )
    assert (
        call(exhibition, "route.plan", terminal_id="t1", to_poi_id="restroom", accessible_only=False)["status"]
        == "found"
    )


@pytest.mark.parametrize(
    ("terminal", "poi", "status"), [("t2", "e1", 403), ("t1", "other", 404), ("t1", "unknown", 404)]
)
def test_route_rejects_wrong_terminal_or_gallery(exhibition, terminal, poi, status):
    with pytest.raises(ToolError) as error:
        call(exhibition, "route.plan", terminal_id=terminal, to_poi_id=poi, accessible_only=False)
    assert error.value.status == status


def test_unapproved_poi_blocks_route_even_if_edges_approved(exhibition):
    registry = catalogue()
    next(p for p in registry["pois"] if p["poi_id"] == "e3")["approved"] = False
    exhibition.execute("catalogue.publish", {"registry": registry, "expected_revision": 1}, CURATOR)
    with pytest.raises(ToolError, match="route_scope_not_found"):
        call(exhibition, "route.plan", terminal_id="t1", to_poi_id="e3", accessible_only=False)


@pytest.mark.parametrize(
    "mutation",
    ["duplicate", "cross-gallery-edge", "bad-origin", "invalid-license-date", "missing-media-entity", "zero-distance"],
)
def test_publication_rejects_inconsistent_catalogue(exhibition, mutation):
    registry = catalogue()
    if mutation == "duplicate":
        registry["pois"].append(copy.deepcopy(registry["pois"][0]))
    elif mutation == "cross-gallery-edge":
        registry["edges"][0]["to_poi_id"] = "other"
    elif mutation == "bad-origin":
        registry["terminals"][0]["origin_poi_id"] = "other"
    elif mutation == "invalid-license-date":
        registry["media"][0]["license_expires_at"] = "invalid"
    elif mutation == "missing-media-entity":
        registry["media"][0]["entity_id"] = "missing"
    else:
        registry["edges"][0]["distance_m"] = 0
    with pytest.raises(ToolError):
        exhibition.execute("catalogue.publish", {"registry": registry, "expected_revision": 1}, CURATOR)
    assert exhibition.store.read()["revision"] == 1


def test_curator_permission_and_cas(exhibition):
    with pytest.raises(ToolError, match="not_allowed"):
        exhibition.execute("catalogue.publish", {"registry": catalogue(), "expected_revision": 1}, VISITOR)
    exhibition.execute("catalogue.publish", {"registry": catalogue(), "expected_revision": 1}, CURATOR)
    with pytest.raises(ToolError, match="revision_conflict"):
        exhibition.execute("catalogue.publish", {"registry": catalogue(), "expected_revision": 1}, CURATOR)


def test_sql_catalogue_persists_and_conflicting_write_is_atomic(tmp_path):
    url = "sqlite:///" + str(tmp_path / "exhibition.db")
    engine = create_engine(url)
    migrate(engine)
    migrate(engine)
    gateway = ExhibitionGateway(SQLCatalogueStore(engine))
    with pytest.raises(ToolError, match="not_published"):
        gateway.store.read()
    gateway.execute("catalogue.publish", {"registry": catalogue(), "expected_revision": 0}, CURATOR)
    engine.dispose()
    engine = create_engine(url)
    try:
        gateway = ExhibitionGateway(SQLCatalogueStore(engine))
        assert call(gateway, "facility.query", kind="restroom")["items"][0]["facility_id"] == "restroom"
        denied = catalogue()
        denied["pois"] = []
        with pytest.raises(ToolError):
            gateway.execute("catalogue.publish", {"registry": denied, "expected_revision": 1}, CURATOR)
        assert gateway.store.read()["revision"] == 1
        with pytest.raises(ToolError, match="revision_conflict"):
            gateway.execute("catalogue.publish", {"registry": catalogue(), "expected_revision": 0}, CURATOR)
        assert gateway.store.read()["registry"] == catalogue()
    finally:
        engine.dispose()


@pytest.mark.parametrize(
    ("demo", "rights", "expiry", "approved", "allowed"),
    [
        (False, "cleared", "2099-01-01T00:00:00Z", True, True),
        (True, "cleared", "2099-01-01T00:00:00Z", True, False),
        (False, "demo-only", "2099-01-01T00:00:00Z", True, False),
        (False, "denied", "2099-01-01T00:00:00Z", True, False),
        (False, "cleared", "2020-01-01T00:00:00Z", True, False),
        (False, "cleared", "2099-01-01T00:00:00Z", False, False),
    ],
)
def test_media_rights_matrix(exhibition, demo, rights, expiry, approved, allowed):
    registry = catalogue()
    registry["demo"] = demo
    registry["media"][0].update(rights=rights, license_expires_at=expiry, approved=approved)
    exhibition.execute("catalogue.publish", {"registry": registry, "expected_revision": 1}, CURATOR)
    args = {**SCOPE, "entity_id": "demo-exhibit-01", "media_id": "demo-photo"}
    if allowed:
        assert exhibition.execute("media.authorize", args, VISITOR)["items"][0]["content_sha256"] == "0" * 64
    else:
        with pytest.raises(ToolError, match="media_rights_not_allowed"):
            exhibition.execute("media.authorize", args, VISITOR)


class PairKnowledge(Knowledge):
    def __init__(self):
        super().__init__()
        self.bad_entity = None

    def call(self, operation, payload):
        if operation == "answer.plan" and payload["entity_id"] == self.bad_entity:
            before = self.state
            self.state = "UNKNOWN"
            try:
                return super().call(operation, payload)
            finally:
                self.state = before
        value = super().call(operation, payload)
        if operation == "answer.plan" and value["facts"]:
            value["facts"][0]["value"] = "青铜" if payload["entity_id"] == "demo-exhibit-01" else "陶瓷"
            ids = ["assertion-" + payload["entity_id"]]
            value["facts"][0]["evidence_ids"] = ids
            value["evidence"]["evidence_ids"] = ids
        return value


@pytest.fixture
def guide(exhibition):
    context, knowledge = ContextClient(), PairKnowledge()
    legacy = json.loads((ROOT / "config/museum-tools.demo.json").read_text())
    supervisor = Supervisor(context, knowledge, MuseumTools(legacy, exhibition=exhibition, context=context))
    request = {
        "schema": "museum-agent-request/1.0",
        "request_id": "r1",
        "session_id": context.snapshot["session_id"],
        "context_snapshot_id": context.snapshot["snapshot_id"],
        "input": {"type": "text", "text": "厕所怎么走", "language": "zh-CN"},
    }
    return supervisor, request, context, knowledge


def test_navigation_no_knowledge_or_canonical_mutation(guide):
    supervisor, request, context, knowledge = guide
    before = context.call("context.get", {"session_id": request["session_id"]})
    result = supervisor.run(request, VISITOR)
    assert result["skill_id"] == "Navigate" and result["status"] == "PARTIAL_SUCCESS"
    text = "".join(s["text"] for s in result["speech"]["segments"])
    assert "虚构" in text and "演示走廊" in text and "10米" in text
    assert "左" not in text and "右" not in text
    assert not knowledge.calls
    assert context.call("context.get", {"session_id": request["session_id"]}) == before


def test_unknown_or_ambiguous_target_is_not_routed(guide):
    supervisor, request, _, _ = guide
    request["input"]["text"] = "带我去展品一和展品二"
    assert supervisor.run(request, VISITOR)["status"] == "NEED_CLARIFICATION"


def test_navigation_short_budget_does_not_truncate_instructions(guide):
    supervisor, request, _, _ = guide
    request["constraints"] = {"max_duration_ms": 1000}
    result = supervisor.run(request, VISITOR)
    assert result["status"] == "NEED_CLARIFICATION"
    assert all("演示走廊" not in s["text"] for s in result["speech"]["segments"])


def test_recommendation_excludes_current_and_previous_and_does_not_select(guide):
    supervisor, request, context, knowledge = guide
    new = context.select("demo-exhibit-02", context.snapshot)
    request.update(context_snapshot_id=new["snapshot_id"])
    request["input"]["text"] = "推荐下一件"
    before = context.call("context.get", {"session_id": request["session_id"]})
    result = supervisor.run(request, VISITOR)
    assert result["skill_id"] == "RecommendNext"
    text = "".join(s["text"] for s in result["speech"]["segments"])
    assert "演示展品三" in text and "10米" in text
    assert not knowledge.calls
    assert context.call("context.get", {"session_id": request["session_id"]}) == before


def comparison_request(guide):
    supervisor, request, context, knowledge = guide
    new = context.select("demo-exhibit-02", context.snapshot)
    request["context_snapshot_id"] = new["snapshot_id"]
    request["input"]["text"] = "比较这个和刚才那个的材质"
    return supervisor, request, context, knowledge


def test_comparison_verifies_both_exhibits_and_preserves_citations(guide):
    supervisor, request, context, knowledge = comparison_request(guide)
    context.select("demo-exhibit-03", context.call("context.get", {"session_id": request["session_id"]}))
    result = supervisor.run(request, VISITOR)
    assert result["skill_id"] == "CompareExhibits" and result["status"] == "SUCCESS"
    assert result["speech"]["segments"][0]["text"] == "这件的材质是陶瓷；刚才那件的材质是青铜。"
    assert len(result["evidence"]["evidence_ids"]) == 2
    assert {p["entity_id"] for op, p in knowledge.calls if op == "claim.verify"} == {
        "demo-exhibit-01",
        "demo-exhibit-02",
    }


def test_comparison_does_not_assert_unverified_differences(guide):
    supervisor, request, _, knowledge = comparison_request(guide)
    knowledge.bad_entity = "demo-exhibit-01"
    result = supervisor.run(request, VISITOR)
    assert result["status"] == "NO_EVIDENCE"
    assert "陶瓷" not in "".join(s["text"] for s in result["speech"]["segments"])


def test_comparison_conflict_blocks_both_answers(guide):
    supervisor, request, _, knowledge = comparison_request(guide)
    knowledge.state = "CONFLICT"
    result = supervisor.run(request, VISITOR)
    assert result["evidence"]["status"] == "CONFLICT"
    assert "陶瓷" not in "".join(s["text"] for s in result["speech"]["segments"])


def test_comparison_budget_does_not_emit_only_one_side(guide):
    supervisor, request, _, _ = comparison_request(guide)
    request["constraints"] = {"max_duration_ms": 1000}
    assert supervisor.run(request, VISITOR)["status"] == "NEED_CLARIFICATION"


def device_client(tmp_path, *, presenter=None, correct_hash=True):
    content = b"synthetic-display-payload"
    path = tmp_path / "fixture.bin"
    path.write_bytes(content)
    asset = {
        "path": str(path),
        "content_sha256": hashlib.sha256(content).hexdigest() if correct_hash else "0" * 64,
        "approved": True,
        "rights": "cleared",
        "demo": False,
        "license_expires_at": "2099-01-01T00:00:00Z",
    }
    calls = []

    def present(media_id, data):
        calls.append((media_id, data))
        if presenter:
            presenter()

    app = create_device_app(
        "fixture-token",
        authorize_session=lambda sid: sid == "session-1",
        resolve_asset=lambda mid: asset if mid == "media-1" else None,
        presenter=present,
    )
    return TestClient(app), calls, asset


def show(client, **overrides):
    return client.post(
        "/v1/show",
        json={"media_id": "media-1", "session_id": "session-1", "request_id": "request-1", **overrides},
        headers={"Authorization": "Bearer fixture-token"},
    )


def test_display_receipt_retries_do_not_repeat_presentation(tmp_path):
    client, calls, _ = device_client(tmp_path)
    assert show(client).status_code == 200
    assert show(client).json()["shown"] is True
    assert len(calls) == 1 and calls[0][1] == b"synthetic-display-payload"
    assert show(client, media_id="media-2").status_code == 409


@pytest.mark.parametrize("scenario", ["session", "asset", "hash", "rights", "expiry", "demo", "approval"])
def test_display_receiver_denies_invalid_bindings(tmp_path, scenario):
    client, calls, asset = device_client(tmp_path, correct_hash=scenario != "hash")
    args = {}
    if scenario == "session":
        args["session_id"] = "other"
    if scenario == "asset":
        args["media_id"] = "unknown"
    if scenario == "rights":
        asset["rights"] = "denied"
    if scenario == "expiry":
        asset["license_expires_at"] = "2020-01-01T00:00:00Z"
    if scenario == "demo":
        asset["demo"] = True
    if scenario == "approval":
        asset["approved"] = False
    assert show(client, **args).status_code in (403, 409)
    assert not calls


def test_failed_presenter_is_not_automatically_retried(tmp_path):
    def fail():
        raise RuntimeError("unknown device outcome")

    client, calls, _ = device_client(tmp_path, presenter=fail)
    assert show(client).status_code == 503
    assert show(client).status_code == 409
    assert len(calls) == 1


@pytest.mark.parametrize(
    "url",
    [
        "http://display.example",
        "http://user:password@localhost",
        "https://display.example?token=secret",
        "file:///tmp/device",
    ],
)
def test_http_display_endpoint_is_configuration_only_and_restricted(url):
    with pytest.raises(ValueError):
        HTTPDeviceSink(url, "fixture-token")


def test_http_adapter_rejects_false_or_mismatched_ack():
    calls = []

    def handle(request):
        calls.append(request)
        return httpx.Response(200, json={"shown": False})

    sink = HTTPDeviceSink("http://127.0.0.1", "fixture-token", transport=httpx.MockTransport(handle))
    try:
        with pytest.raises(ToolError, match="invalid_display_acknowledgement"):
            sink.show_request("media-1", "session-1", "request-1")
        assert calls[0].url.path == "/v1/show"
    finally:
        sink.close()


def test_license_timezone_is_required(exhibition):
    registry = catalogue()
    registry["media"][0]["license_expires_at"] = "2099-01-01T00:00:00"
    with pytest.raises(ToolError, match="license_date"):
        exhibition.execute("catalogue.publish", {"registry": registry, "expected_revision": 1}, CURATOR)


def test_real_loopback_http_display_adapter_with_sql_gateway(guide, exhibition, tmp_path):
    import socket
    import threading
    import time

    import uvicorn

    supervisor, request, context, _ = guide
    content = b"synthetic-local-device-integration"
    path = tmp_path / "fixture.bin"
    path.write_bytes(content)
    registry = catalogue()
    registry["demo"] = False
    registry["media"][0].update(rights="cleared", content_sha256=hashlib.sha256(content).hexdigest())
    engine = create_engine(
        "sqlite:///" + str(tmp_path / "device-catalogue.db"), connect_args={"check_same_thread": False}
    )
    migrate(engine)
    gateway = ExhibitionGateway(SQLCatalogueStore(engine))
    gateway.execute("catalogue.publish", {"registry": registry, "expected_revision": 0}, CURATOR)
    supervisor.tools.exhibition = gateway
    calls = []

    def resolve(media_id):
        value = gateway.execute(
            "media.authorize", {**SCOPE, "entity_id": "demo-exhibit-01", "media_id": media_id}, VISITOR
        )
        return {**value["items"][0], "demo": value["demo"], "path": str(path)}

    app = create_device_app(
        "loopback-fixture-token",
        authorize_session=lambda sid: sid == request["session_id"],
        resolve_asset=resolve,
        presenter=lambda mid, data: calls.append((mid, data)),
    )
    socket_handle = socket.socket()
    socket_handle.bind(("127.0.0.1", 0))
    port = socket_handle.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(app, log_level="error", lifespan="off"))
    thread = threading.Thread(target=server.run, kwargs={"sockets": [socket_handle]}, daemon=True)
    thread.start()
    sink = HTTPDeviceSink(f"http://127.0.0.1:{port}", "loopback-fixture-token")
    try:
        deadline = time.monotonic() + 5
        while not server.started and thread.is_alive() and time.monotonic() < deadline:
            time.sleep(0.005)
        assert server.started
        supervisor.tools.device = sink
        supervisor.orchestrator.interaction = InteractionDirector(layout={"screen_side": "right"})
        request["input"]["text"] = "给我看看它的照片"
        api = TestClient(create_app({"t1": TerminalRuntime("agent-test-token", VISITOR, supervisor)}))
        first = api.post("/v1/respond", json=request, headers={"Authorization": "Bearer agent-test-token"})
        assert first.status_code == 200
        result = first.json()
        assert result["data"]["status"] == "SUCCESS"
        assert result["interaction"]["cues"][0]["gaze_target"] == "screen_right"
        assert calls == [("demo-photo", content)]
        assert (
            api.post("/v1/respond", json=request, headers={"Authorization": "Bearer agent-test-token"}).json() == result
        )
        assert calls == [("demo-photo", content)]
        # A gateway retry without Supervisor cache is deduplicated by the receiver too.
        sink.show_request("demo-photo", request["session_id"], request["request_id"])
        assert len(calls) == 1
        registry["media"][0]["rights"] = "denied"
        gateway.execute("catalogue.publish", {"registry": registry, "expected_revision": 1}, CURATOR)
        request["request_id"] = "r2"
        failed = api.post("/v1/respond", json=request, headers={"Authorization": "Bearer agent-test-token"}).json()
        assert failed["data"]["status"] == "NO_EVIDENCE"
        assert len(calls) == 1
        assert (
            context.call("context.get", {"session_id": request["session_id"]})["exhibit"]["entity_id"]
            == "demo-exhibit-01"
        )
    finally:
        sink.close()
        server.should_exit = True
        thread.join(timeout=5)
        socket_handle.close()
        engine.dispose()


def test_show_rechecks_rights_between_list_and_execution(guide, exhibition):
    supervisor, request, _, _ = guide
    registry = catalogue()
    registry["demo"] = False
    registry["media"][0]["rights"] = "cleared"
    exhibition.execute("catalogue.publish", {"registry": registry, "expected_revision": 1}, CURATOR)
    calls = []

    class Sink:
        def show(self, media_id, session_id):
            raise AssertionError("legacy sink must not be used")

        def show_request(self, media_id, session_id, request_id):
            calls.append(media_id)

    supervisor.tools.device = Sink()
    old = exhibition.execute

    def execute(operation, payload, principal):
        result = old(operation, payload, principal)
        if operation == "media.list":
            registry["media"][0]["rights"] = "denied"
            old("catalogue.publish", {"registry": registry, "expected_revision": 2}, CURATOR)
        return result

    exhibition.execute = execute
    request["input"]["text"] = "给我看看它的照片"
    assert supervisor.run(request, VISITOR)["status"] == "NOT_ALLOWED"
    assert not calls


def test_display_session_is_revalidated_at_tool_boundary(guide, exhibition):
    supervisor, request, _, _ = guide
    registry = catalogue()
    registry["demo"] = False
    registry["media"][0]["rights"] = "cleared"
    exhibition.execute("catalogue.publish", {"registry": registry, "expected_revision": 1}, CURATOR)

    class Sink:
        def show(self, media_id, session_id):
            raise AssertionError

        def show_request(self, media_id, session_id, request_id):
            raise AssertionError

    supervisor.tools.device = Sink()
    # Principal cannot borrow another terminal's already-authenticated Context client.
    other = Principal("terminal:t2", VISITOR.permissions)
    with pytest.raises(ToolError, match="display_session_not_allowed"):
        supervisor.tools.call(
            "media.show",
            {
                **SCOPE,
                "entity_id": "demo-exhibit-01",
                "media_id": "demo-photo",
                "session_id": request["session_id"],
                "request_id": "r2",
            },
            other,
        )


def test_uninitialized_database_is_a_tool_failure():
    engine = create_engine("sqlite://")
    try:
        with pytest.raises(ToolError, match="exhibition_storage_unavailable"):
            SQLCatalogueStore(engine).read()
    finally:
        engine.dispose()


def test_route_argument_schema_is_not_bypassed_by_owner_guard(exhibition):
    with pytest.raises(ToolError, match="invalid_arguments"):
        call(exhibition, "route.plan", terminal_id=42, to_poi_id="e3", accessible_only=False)


def test_agent_tools_cannot_publish_catalogue(guide):
    supervisor, _, _, _ = guide
    with pytest.raises(ToolError, match="unknown_tool"):
        supervisor.tools.call("catalogue.publish", {"registry": catalogue(), "expected_revision": 1}, CURATOR)


def test_loopback_smoke_cli_is_reproducible(tmp_path):
    import subprocess
    import sys

    output = tmp_path / "report.json"
    completed = subprocess.run(
        [sys.executable, str(ROOT / "scripts/exhibition_http_smoke.py"), "--output", str(output)],
        capture_output=True,
        text=True,
        check=False,
    )
    assert completed.returncode == 0, completed.stdout + completed.stderr
    report = json.loads(output.read_text())
    assert report["http_adapter"] == "PASS"
    assert report["presentation_callbacks"] == 1
    assert report["hash_tamper_denied"] is True
    assert report["rights_revocation_denied"] is True
    assert report["physical_display_acceptance"] is None


@pytest.mark.parametrize("shown", [1, "true", None])
def test_device_ack_requires_boolean_true(shown):
    def handler(request):
        return httpx.Response(200, json={**json.loads(request.content), "shown": shown})

    sink = HTTPDeviceSink("http://127.0.0.1", "fixture-token", transport=httpx.MockTransport(handler))
    try:
        with pytest.raises(ToolError, match="invalid_display_acknowledgement"):
            sink.show_request("media-1", "session-1", "request-1")
    finally:
        sink.close()


def test_http_redirect_is_never_followed():
    calls = []

    def handler(request):
        calls.append(request)
        return httpx.Response(307, headers={"Location": "https://unexpected.invalid/"})

    sink = HTTPDeviceSink("http://127.0.0.1", "fixture-token", transport=httpx.MockTransport(handler))
    try:
        with pytest.raises(ToolError, match="display_unavailable"):
            sink.show_request("media-1", "session-1", "request-1")
        assert len(calls) == 1
    finally:
        sink.close()


def test_facility_where_question_returns_location_route_instead_of_just_label(guide):
    supervisor, request, _, knowledge = guide
    request["input"]["text"] = "厕所在哪里？"
    result = supervisor.run(request, VISITOR)
    text = "".join(s["text"] for s in result["speech"]["segments"])
    assert result["skill_id"] == "FacilityQuery"
    assert "演示走廊" in text and "10米" in text and "虚构" in text
    assert not knowledge.calls


def test_catalogue_cli_explicit_migration_publication_and_status(tmp_path):
    import os
    import subprocess
    import sys

    url = "sqlite:///" + str(tmp_path / "cli.db")
    env = {**os.environ, "PYTHONPATH": str(ROOT / "services/museum-tool-gateway")}
    prefix = [sys.executable, "-m", "museum_tool_gateway.exhibition_cli", "--database-url", url]
    for args in [["migrate"], ["publish", str(ROOT / "config/exhibition.demo.json"), "--expected-revision", "0"]]:
        result = subprocess.run([*prefix, *args], env=env, capture_output=True, text=True, check=False)
        assert result.returncode == 0, result.stdout + result.stderr
    result = subprocess.run([*prefix, "status"], env=env, capture_output=True, text=True, check=False)
    assert result.returncode == 0
    assert json.loads(result.stdout) == {"schema_version": 1, "revision": 1, "demo": True}
