from __future__ import annotations

import base64
import io
import json

import httpx
import pytest
from docx import Document
from fastapi.testclient import TestClient
from museum_cms.api import create_app
from museum_cms.client import KnowledgeClient
from museum_cms.service import ROOT, ConsoleGateway, DeviceRegistry, Operator, QuestionJournal
from museum_knowledge.api import READ, WRITE
from museum_knowledge.database import make_engine, migrate
from museum_knowledge.gateway import KnowledgeGateway
from museum_tool_gateway.gateway import Principal, ToolError


class LocalKnowledge:
    def __init__(self, gateway, permissions):
        self.gateway, self.principal = gateway, Principal("cms-test", permissions)

    def call(self, operation, payload):
        return self.gateway.execute(operation, payload, self.principal)


def source():
    return {
        "source_id": "source-1",
        "title": "合成目录",
        "source_type": "catalog",
        "authority": "A1",
        "citation": "合成资料",
        "rights": "仅测试",
        "review_status": "draft",
        "version": 1,
    }


def question(**changes):
    return {
        "schema": "museum-question-record/0.1",
        "record_id": "q1",
        "session_id": "s1",
        "turn_id": "t1",
        "evidence_status": "UNKNOWN",
        "predicate": "material",
        "observed_at": "2026-10-14T10:00:00Z",
        **changes,
    }


@pytest.fixture
def console():
    engine = make_engine("sqlite://")
    migrate(engine)
    gateway = KnowledgeGateway(engine)
    result = ConsoleGateway(
        LocalKnowledge(gateway, READ),
        LocalKnowledge(gateway, WRITE),
        questions=QuestionJournal(),
        devices=DeviceRegistry(["screen-1", "screen-2"]),
        release=json.loads((ROOT / "config/release.demo.json").read_text()),
    )
    yield result
    engine.dispose()


@pytest.fixture
def client(console):
    with TestClient(
        create_app(
            console,
            {
                "view": Operator("test-view", "viewer"),
                "edit": Operator("test-edit", "editor"),
                "review": Operator("test-review", "curator"),
                "device": Operator("test-device", "device", "screen-1"),
            },
        )
    ) as client:
        yield client


def post(client, operation, payload=None, role="edit"):
    return client.post("/v1/tools/" + operation, json=payload or {}, headers={"Authorization": "Bearer test-" + role})


def test_editor_upload_bind_curator_approval_and_revoke(client):
    assert post(client, "source.create", {"payload": source()}).status_code == 200
    approved = {**source(), "version": 2, "review_status": "approved"}
    assert post(client, "source.review", {"expected": source(), "payload": approved}, "review").status_code == 200
    entity = {
        "entity_id": "e1",
        "entity_type": "exhibit",
        "name": "合成展品",
        "aliases": [],
        "source_ids": ["source-1"],
    }
    assert post(client, "entity.create", {"payload": entity}).status_code == 200
    document = Document()
    document.add_paragraph("合成展品的材质为青铜。")
    stream = io.BytesIO()
    document.save(stream)
    response = post(
        client,
        "document.ingest",
        {
            "source_id": "source-1",
            "filename": "fixture.docx",
            "content_base64": base64.b64encode(stream.getvalue()).decode(),
        },
    )
    assert response.status_code == 200
    chunk = post(client, "source.chunks", {"source_id": "source-1"}, "view").json()["data"][0]
    assert post(client, "chunk.bind", {"chunk_id": chunk["chunk_id"], "entity_ids": ["e1"]}).status_code == 200
    assertion = {
        "assertion_id": "a1",
        "entity_id": "e1",
        "predicate": "material",
        "value": "青铜",
        "source_id": "source-1",
        "source_version": 2,
        "chunk_id": chunk["chunk_id"],
        "quote": "材质为青铜",
        "relation": "direct",
        "review_status": "draft",
    }
    assert post(client, "assertion.create", {"payload": assertion}).status_code == 200
    query = {"entity_id": "e1", "predicate": "material"}
    assert post(client, "evidence.evaluate", query, "view").json()["data"]["status"] == "UNKNOWN"
    review = {"assertion_id": "a1", "review_status": "approved"}
    assert post(client, "assertion.review", review).status_code == 403
    assert post(client, "assertion.review", review, "review").status_code == 200
    assert post(client, "evidence.evaluate", query, "view").json()["data"]["status"] == "CONFIRMED"
    assert post(client, "assertion.review", {**review, "review_status": "rejected"}, "review").status_code == 200
    assert post(client, "evidence.evaluate", query, "view").json()["data"]["status"] == "UNKNOWN"


def test_edit_conflict_and_source_review_no_content_mutation(client):
    post(client, "source.create", {"payload": source()})
    changed = {**source(), "title": "新标题", "version": 2}
    assert (
        post(client, "source.replace", {"identifier": "source-1", "expected": source(), "payload": changed}).status_code
        == 200
    )
    assert (
        post(client, "source.replace", {"identifier": "source-1", "expected": source(), "payload": changed}).status_code
        == 409
    )
    assert (
        post(
            client,
            "source.review",
            {"expected": changed, "payload": {**changed, "title": "篡改", "version": 3}},
            "review",
        ).status_code
        == 422
    )


@pytest.mark.parametrize(
    "role,op,payload,status",
    [
        ("view", "source.create", {"payload": source()}, 403),
        ("edit", "source.create", {"payload": {**source(), "review_status": "approved"}}, 403),
        ("review", "source.create", {"payload": {**source(), "review_status": "approved"}}, 403),
        ("view", "question.add", {"record": question()}, 403),
        ("edit", "bundle.import", {"bundle": {}}, 404),
        ("edit", "source.delete", {"identifier": "s1"}, 404),
        ("view", "device.heartbeat", {"device_id": "screen-1", "state": "ready", "release_id": "r1"}, 403),
        ("device", "source.list", {}, 403),
        ("device", "device.heartbeat", {"device_id": "screen-2", "state": "ready", "release_id": "r1"}, 403),
        ("edit", "document.ingest", {"source_id": "s1", "filename": "../../file.pdf", "content_base64": "abc"}, 422),
    ],
)
def test_permission_and_schema_matrix(client, role, op, payload, status):
    assert post(client, op, payload, role).status_code == status


def test_device_status_unknown_fresh_stale_and_scope(client, console):
    clock = [0.0]
    console.devices.clock = lambda: clock[0]
    assert post(client, "device.list", role="view").json()["data"]["items"][0]["heartbeat_status"] == "unknown"
    assert (
        post(
            client, "device.heartbeat", {"device_id": "screen-1", "state": "ready", "release_id": "r1"}, "device"
        ).status_code
        == 200
    )
    clock[0] = 29.0
    rows = post(client, "device.list", role="view").json()["data"]["items"]
    assert rows[0]["heartbeat_status"] == "fresh"
    assert rows[1]["heartbeat_status"] == "unknown"
    clock[0] = 30.0
    assert post(client, "device.list", role="view").json()["data"]["items"][0]["heartbeat_status"] == "stale"


def test_question_privacy_gaps_and_expiry(client, console):
    now = [0.0]
    console.questions.clock = lambda: now[0]
    assert post(client, "question.add", {"record": question(question="游客原句", text_consent=True)}).status_code == 403
    assert post(client, "question.add", {"record": question()}).status_code == 200
    assert (
        post(client, "question.add", {"record": question(record_id="q2", evidence_status="CONFIRMED")}).status_code
        == 200
    )
    assert post(client, "gap.list", role="view").json()["data"]["total"] == 1
    assert post(client, "question.list", role="view").json()["data"]["total"] == 2
    assert post(client, "question.add", {"record": question(predicate="period")}).status_code == 409
    now[0] = 86400.0
    assert post(client, "question.list", role="view").json()["data"]["total"] == 0


def test_question_consent_capacity_and_bad_time():
    journal = QuestionJournal(retain_text=True, capacity=1)
    with pytest.raises(ToolError, match="disabled"):
        journal.add(question(question="原句", text_consent=False))
    journal.add(question(question="原句", text_consent=True))
    assert journal.add(question(question="原句", text_consent=True))["duplicate"]
    with pytest.raises(ToolError, match="full"):
        journal.add(question(record_id="other"))
    with pytest.raises(ToolError, match="invalid"):
        journal.add(question(observed_at="invalid"))


def test_ux_import_replay_dedup_mode_and_bad_batch(client):
    events = json.loads((ROOT / "tests/fixtures/ux-events.synthetic.json").read_text())
    assert post(client, "ux.import", {"events": events, "mode": "synthetic"}, "view").status_code == 403
    for _ in range(2):
        assert post(client, "ux.import", {"events": events, "mode": "synthetic"}).status_code == 200
    report = post(client, "ux.report", role="view").json()["data"]
    assert report["event_count"] == 43 and report["data_mode"] == "synthetic"
    assert report["conversation"]["second_turn_rate"] == pytest.approx(2 / 3)
    assert post(client, "ux.import", {"events": events, "mode": "operator-observed"}).status_code == 409
    assert (
        post(
            client,
            "ux.import",
            {
                "events": [{**events[0], "event_id": "new", "kind": "playback", "data": {"action": "stop"}}],
                "mode": "synthetic",
            },
        ).status_code
        == 422
    )
    replayed = post(client, "conversation.replay", {"session_id": "synthetic_session_0"}, "view").json()["data"]
    assert replayed["execution"] is False
    assert all(e["session_id"] == "synthetic_session_0" for e in replayed["timeline"])
    assert post(client, "ux.report", role="view").json()["data"]["event_count"] == 43


def test_shell_no_data_auth_errors_csp_and_assets(client):
    home = client.get("/")
    assert home.status_code == 200 and "知识编辑" in home.text
    assert home.headers["cache-control"] == "no-store"
    assert "frame-ancestors 'none'" in home.headers["content-security-policy"]
    assert client.get("/assets/app.js").status_code == 200
    assert client.get("/assets/notallowed").status_code == 404
    assert client.post("/v1/tools/release.get", json={}).status_code == 401
    assert (
        client.post(
            "/v1/tools/release.get",
            content="[]",
            headers={"Authorization": "Bearer test-view", "Content-Type": "application/json"},
        ).status_code
        == 422
    )
    assert (
        client.post("/v1/tools/release.get", content="{}", headers={"Authorization": "Bearer test-view"}).status_code
        == 415
    )


@pytest.mark.parametrize(
    "url", ["http://remote.example", "https://user:secret@host", "https://host/path", "https://host/?x=1"]
)
def test_client_rejects_untrusted_url_config(url):
    with pytest.raises(ValueError):
        KnowledgeClient(url, "key")


def test_client_preserves_business_errors_and_does_not_redirect():
    for status, expected in [(409, 409), (422, 422), (302, 503), (500, 503)]:
        transport = httpx.MockTransport(
            lambda req, result_status=status: httpx.Response(result_status, json={"error": "version_must_increase"})
        )
        client = KnowledgeClient("http://127.0.0.1", "test", transport=transport)
        try:
            with pytest.raises(ToolError) as error:
                client.call("source.list", {})
            assert error.value.status == expected
        finally:
            client.close()
