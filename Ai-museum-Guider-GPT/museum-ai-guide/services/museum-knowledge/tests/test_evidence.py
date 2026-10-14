from __future__ import annotations

import base64
import io
import json

import httpx
import pytest
from docx import Document
from fastapi.testclient import TestClient
from jsonschema import Draft202012Validator, ValidationError
from museum_knowledge.api import create_app
from museum_knowledge.contracts import ROOT, KnowledgeError
from museum_knowledge.database import make_engine, migrate, rollback_extension_empty, versions
from museum_knowledge.gateway import KnowledgeGateway
from museum_knowledge.migrations.v0001 import metadata
from museum_knowledge.migrations.v0001 import source as source_table
from museum_tool_gateway.gateway import Principal, ToolError
from sqlalchemy import insert, select

CURATOR = Principal(
    "rule-test",
    frozenset({"knowledge.read", "knowledge.write", "knowledge.ingest", "knowledge.retrieve", "evidence.curate"}),
)
READER = Principal("reader", frozenset({"knowledge.read", "knowledge.retrieve"}))


@pytest.fixture
def engine():
    engine = make_engine("sqlite://")
    migrate(engine)
    yield engine
    engine.dispose()


@pytest.fixture
def gateway(engine):
    return KnowledgeGateway(engine)


def seed(
    gateway,
    source_id="s1",
    entity_id="e1",
    text="合成规则夹具：材质为青铜，颜色为绿色。",
    authority="A1",
    source_type="catalog",
):
    source = {
        "source_id": source_id,
        "title": "合成规则测试来源，不是馆藏",
        "source_type": source_type,
        "authority": authority,
        "citation": "合成测试原文",
        "rights": "开发测试",
        "review_status": "approved",
        "version": 1,
    }
    gateway.execute("source.create", {"payload": source}, CURATOR)
    try:
        entity = gateway.execute("entity.get", {"identifier": entity_id}, CURATOR)
    except KnowledgeError:
        entity = {
            "entity_id": entity_id,
            "name": "合成测试对象",
            "entity_type": "exhibit",
            "aliases": [],
            "source_ids": [source_id],
        }
        gateway.execute("entity.create", {"payload": entity}, CURATOR)
    else:
        entity["source_ids"] = [*entity["source_ids"], source_id]
        gateway.execute("entity.replace", {"identifier": entity_id, "payload": entity}, CURATOR)
    document = Document()
    document.add_paragraph(text)
    stream = io.BytesIO()
    document.save(stream)
    gateway.execute(
        "document.ingest",
        {
            "source_id": source_id,
            "filename": "synthetic.docx",
            "content_base64": base64.b64encode(stream.getvalue()).decode(),
        },
        CURATOR,
    )
    chunk = gateway.execute("source.chunks", {"source_id": source_id}, CURATOR)[0]
    gateway.execute("chunk.bind", {"chunk_id": chunk["chunk_id"], "entity_ids": [entity_id]}, CURATOR)
    return source, chunk


def claim(
    gateway,
    chunk,
    *,
    identifier="a1",
    entity_id="e1",
    value="青铜",
    predicate="material",
    relation="direct",
    review_status="approved",
):
    payload = {
        "assertion_id": identifier,
        "entity_id": entity_id,
        "predicate": predicate,
        "value": value,
        "source_id": chunk["source_id"],
        "source_version": 1,
        "chunk_id": chunk["chunk_id"],
        "quote": chunk["text"],
        "relation": relation,
        "review_status": review_status,
    }
    gateway.execute("assertion.create", {"payload": payload}, CURATOR)
    return payload


@pytest.mark.parametrize(
    "authority,relation,expected",
    [
        ("A1", "direct", "CONFIRMED"),
        ("A4", "direct", "CONFIRMED"),
        ("A5", "direct", "PARTIAL"),
        ("A7", "direct", "PARTIAL"),
        ("A1", "inferred", "INFERRED"),
    ],
)
def test_gate_and_answer_plan_states(gateway, authority, relation, expected):
    _, chunk = seed(gateway, authority=authority)
    claim(gateway, chunk, relation=relation)
    result = gateway.execute("evidence.evaluate", {"entity_id": "e1", "predicate": "material"}, READER)
    assert result["status"] == expected
    plan = gateway.execute(
        "answer.plan", {"question": "材质是什么？", "entity_id": "e1", "predicate": "material"}, READER
    )
    assert plan["evidence"]["status"] == expected
    assert bool(plan["direct_answer"]) == (expected == "CONFIRMED")
    assert bool(plan["facts"]) == (expected == "CONFIRMED")
    assert bool(plan["fallback"]) == (expected != "CONFIRMED")


def test_conflict_blocks_answer_even_if_one_source_is_stronger(gateway):
    _, one = seed(gateway)
    _, two = seed(gateway, source_id="s2", text="合成夹具：材质为玉石。", authority="A7")
    claim(gateway, one)
    claim(gateway, two, identifier="a2", value="玉石")
    result = gateway.execute(
        "answer.plan", {"question": "材质是什么？", "entity_id": "e1", "predicate": "material"}, READER
    )
    assert result["evidence"]["status"] == "CONFLICT"
    assert result["direct_answer"] is None
    assert result["facts"] == []
    assert set(result["evidence"]["evidence_ids"]) == {"a1", "a2"}


@pytest.mark.parametrize("cause", ["demo", "source_draft", "assertion_draft", "stale", "unbound"])
def test_ineligible_evidence_remains_unknown(gateway, cause):
    source, chunk = seed(gateway, source_type="demo" if cause == "demo" else "catalog")
    claim(gateway, chunk, review_status="draft" if cause == "assertion_draft" else "approved")
    if cause in ("source_draft", "stale"):
        updated = {**source, "version": 2, "review_status": "draft" if cause == "source_draft" else "approved"}
        gateway.execute("source.replace", {"identifier": "s1", "payload": updated}, CURATOR)
    if cause == "unbound":
        gateway.execute("chunk.bind", {"chunk_id": chunk["chunk_id"], "entity_ids": []}, CURATOR)
    result = gateway.execute("evidence.evaluate", {"entity_id": "e1", "predicate": "material"}, READER)
    assert result["status"] == "UNKNOWN"
    assert result["excluded"]
    plan = gateway.execute(
        "answer.plan", {"question": "材质是什么？", "entity_id": "e1", "predicate": "material"}, READER
    )
    assert plan["direct_answer"] is None
    assert plan["facts"] == []


def test_inferred_claim_cannot_borrow_direct_confirmation(gateway):
    _, chunk = seed(gateway)
    claim(gateway, chunk)
    claim(gateway, chunk, identifier="inference", value="玉石", relation="inferred")
    result = gateway.execute("claim.verify", {"entity_id": "e1", "predicate": "material", "value": "玉石"}, READER)
    assert result["status"] == "INFERRED"
    assert not result["supported"]
    unsupported = gateway.execute("claim.verify", {"entity_id": "e1", "predicate": "material", "value": "金"}, READER)
    assert unsupported["status"] == "UNKNOWN"
    assert not unsupported["supported"]


def test_duplicate_weak_claims_cannot_inflate_support(gateway):
    _, chunk = seed(gateway, authority="A5")
    for index in range(5):
        claim(gateway, chunk, identifier=f"a{index}")
    result = gateway.execute("evidence.evaluate", {"entity_id": "e1", "predicate": "material"}, READER)
    assert result["status"] == "PARTIAL"
    assert result["support_score"] == 0.65


def test_fabricated_quote_and_wrong_entity_rejected(gateway):
    _, chunk = seed(gateway)
    payload = claim(gateway, chunk)
    for changed in (
        {"assertion_id": "fake-quote", "quote": "不在原文中"},
        {"assertion_id": "fake-value", "value": "黄金"},
    ):
        with pytest.raises(KnowledgeError):
            gateway.execute("assertion.create", {"payload": {**payload, **changed}}, CURATOR)
    gateway.execute(
        "entity.create",
        {
            "payload": {
                "entity_id": "other",
                "name": "另一件展品",
                "entity_type": "exhibit",
                "aliases": [],
                "source_ids": ["s1"],
            }
        },
        CURATOR,
    )
    with pytest.raises(KnowledgeError, match="chunk_not_bound"):
        gateway.execute(
            "assertion.create", {"payload": {**payload, "assertion_id": "wrong-entity", "entity_id": "other"}}, CURATOR
        )
    with pytest.raises(KnowledgeError, match="not_found"):
        gateway.execute("chunk.bind", {"chunk_id": chunk["chunk_id"], "entity_ids": ["missing"]}, CURATOR)


def test_shared_source_does_not_leak_other_exhibit_chunks(gateway):
    _, chunk = seed(gateway)
    gateway.execute(
        "entity.create",
        {
            "payload": {
                "entity_id": "other",
                "name": "同本图录另一展品",
                "entity_type": "exhibit",
                "aliases": [],
                "source_ids": ["s1"],
            }
        },
        CURATOR,
    )
    result = gateway.execute("retrieval.search", {"question": "青铜", "entity_id": "other"}, READER)
    assert result["candidates"] == []
    result = gateway.execute("retrieval.search", {"question": "青铜", "entity_id": "e1"}, READER)
    assert result["candidates"][0]["chunk_id"] == chunk["chunk_id"]
    assert result["candidates"][0]["evidence_status"] == "UNKNOWN"


@pytest.mark.parametrize("mode", ["vector", "keyword", "hybrid"])
def test_local_retrieval_modes(gateway, mode):
    _, chunk = seed(gateway)
    result = gateway.execute("retrieval.search", {"question": "青铜", "entity_id": "e1", "mode": mode}, READER)
    assert result["candidates"][0]["chunk_id"] == chunk["chunk_id"]
    assert 0 < result["candidates"][0]["retrieval_score"] <= 1
    assert result["candidates"][0]["citation"]


def test_reranker_seam_and_invalid_response(engine):
    class RejectAll:
        def scores(self, question, candidates):
            return []

    gateway = KnowledgeGateway(engine, reranker=RejectAll())
    seed(gateway)
    with pytest.raises(KnowledgeError, match="invalid_reranker_response"):
        gateway.execute("retrieval.search", {"question": "青铜"}, READER)


def test_curated_review_revocation_and_permission_checks(gateway, engine):
    _, chunk = seed(gateway)
    payload = claim(gateway, chunk, review_status="draft")
    with pytest.raises(ToolError, match="not_allowed"):
        gateway.execute(
            "assertion.review", {"assertion_id": payload["assertion_id"], "review_status": "approved"}, READER
        )
    gateway.execute("assertion.review", {"assertion_id": "a1", "review_status": "approved"}, CURATOR)
    assert (
        gateway.execute("evidence.evaluate", {"entity_id": "e1", "predicate": "material"}, READER)["status"]
        == "CONFIRMED"
    )
    gateway.execute("assertion.review", {"assertion_id": "a1", "review_status": "rejected"}, CURATOR)
    assert (
        gateway.execute("evidence.evaluate", {"entity_id": "e1", "predicate": "material"}, READER)["status"]
        == "UNKNOWN"
    )
    with TestClient(create_app(engine, "test-write", "test-read")) as client:
        assert (
            client.post(
                "/v1/tools/assertion.create", json={"payload": payload}, headers={"Authorization": "Bearer test-read"}
            ).status_code
            == 403
        )
        response = client.post(
            "/v1/tools/answer.plan",
            json={"question": "材质？", "entity_id": "e1", "predicate": "material"},
            headers={"Authorization": "Bearer test-read"},
        )
        assert response.json()["data"]["evidence"]["status"] == "UNKNOWN"
        assert (
            client.post(
                "/v1/tools/evidence.evaluate",
                json={"entity_id": "e1", "predicate": "material", "status": "CONFIRMED"},
                headers={"Authorization": "Bearer test-read"},
            ).status_code
            == 422
        )


def test_answer_contract_rejects_unknown_fact_answer(gateway):
    seed(gateway)
    plan = gateway.execute("answer.plan", {"question": "材质？", "entity_id": "e1", "predicate": "material"}, READER)
    plan["direct_answer"] = "编造的回答"
    schema = json.loads((ROOT / "contracts/agent/answer-plan.schema.json").read_text())
    with pytest.raises(ValidationError):
        Draft202012Validator(schema).validate(plan)


def test_v1_upgrade_preserves_data_and_empty_extension_downgrade():
    engine = make_engine("sqlite://")
    with engine.begin() as connection:
        versions.create(connection)
        metadata.create_all(connection)
        connection.execute(insert(versions).values(version=1))
        payload = {"source_id": "legacy", "title": "old", "authority": "A1", "review_status": "draft", "version": 1}
        connection.execute(insert(source_table).values(**payload, payload=payload))
    migrate(engine)
    with engine.connect() as connection:
        assert connection.scalar(select(source_table.c.title)) == "old"
        assert connection.scalar(select(versions.c.version)) == 2
    rollback_extension_empty(engine)
    with engine.connect() as connection:
        assert connection.scalar(select(source_table.c.title)) == "old"
        assert connection.scalar(select(versions.c.version)) == 1
    migrate(engine)
    engine.dispose()


def test_remote_chunk_mapping_scope_text_and_dedup(engine):
    from museum_knowledge.ragflow import RAGFlowGateway

    records = []

    def transport(request):
        payload = json.loads(request.content)
        assert payload["document_ids"] == ["d1"]
        assert payload["keywords_similarity_weight"] == 0.0
        return httpx.Response(200, json={"code": 0, "data": {"chunks": records}})

    remote = RAGFlowGateway("http://ragflow.test", "test-key", ["ds"], transport=httpx.MockTransport(transport))
    gateway = KnowledgeGateway(engine, ragflow=remote)
    try:
        _, one = seed(gateway)
        _, two = seed(gateway, source_id="s2", entity_id="e2")
        for chunk, doc, remote_id in ((one, "d1", "r1"), (two, "d2", "r2")):
            gateway.execute(
                "ragflow.link",
                {
                    "payload": {
                        "dataset_id": "ds",
                        "document_id": doc,
                        "remote_chunk_id": remote_id,
                        "chunk_id": chunk["chunk_id"],
                    }
                },
                CURATOR,
            )
        records.extend(
            [
                {"id": "r1", "content": one["text"], "document_id": "d1", "dataset_id": "ds", "similarity": 0.9},
                {"id": "r2", "content": two["text"], "document_id": "d2", "dataset_id": "ds", "similarity": 0.99},
                {"id": "r1", "content": "篡改的原文", "document_id": "d1", "dataset_id": "ds", "similarity": 1.0},
                {"id": "r1", "content": one["text"], "document_id": "d1", "dataset_id": "ds", "similarity": 0.8},
            ]
        )
        result = gateway.execute(
            "retrieval.search", {"question": "青铜", "entity_id": "e1", "mode": "vector", "backend": "ragflow"}, READER
        )
        assert len(result["candidates"]) == 1
        assert result["candidates"][0]["chunk_id"] == one["chunk_id"]
        assert result["candidates"][0]["evidence_status"] == "UNKNOWN"
    finally:
        remote.close()


def test_reranker_changes_order_and_embedding_seam(engine):
    class InjectedEmbedding:
        def embed(self, text):
            return {"semantic-dimension": 1.0}

    class PreferSecond:
        def scores(self, question, candidates):
            return [1.0 if "玉石" in item["text"] else 0.1 for item in candidates]

    gateway = KnowledgeGateway(engine, embedder=InjectedEmbedding(), reranker=PreferSecond())
    _, one = seed(gateway)
    _, two = seed(gateway, source_id="s2", text="第二条：材质为玉石。")
    result = gateway.execute("retrieval.search", {"question": "器物材料", "entity_id": "e1", "mode": "vector"}, READER)
    assert result["candidates"][0]["chunk_id"] == two["chunk_id"]
    assert result["candidates"][1]["chunk_id"] == one["chunk_id"]


def test_extension_rollback_refuses_curated_data(gateway, engine):
    seed(gateway)
    with pytest.raises(KnowledgeError, match="rollback_requires_empty_extension"):
        rollback_extension_empty(engine)


def test_review_cannot_reapprove_stale_assertion(gateway):
    source, chunk = seed(gateway)
    claim(gateway, chunk)
    gateway.execute("source.replace", {"identifier": "s1", "payload": {**source, "version": 2}}, CURATOR)
    with pytest.raises(KnowledgeError, match="assertion_source_mismatch"):
        gateway.execute("assertion.review", {"assertion_id": "a1", "review_status": "approved"}, CURATOR)


def test_golden_question_corpus():
    import runpy

    runner = runpy.run_path(str(ROOT / "scripts/run_evidence_golden.py"), run_name="golden_regression")
    report = runner["run_cases"]()
    assert report["total"] == 200
    assert report["passed"] == 200
    assert set(report["states"]) == {"CONFIRMED", "PARTIAL", "INFERRED", "UNKNOWN", "CONFLICT"}
    assert report["real_museum_accuracy"] is None


def test_entity_source_revocation_invalidates_scope_and_evidence(gateway):
    _, one = seed(gateway)
    claim(gateway, one)
    seed(gateway, source_id="s2", text="另一个来源。")
    entity = gateway.execute("entity.get", {"identifier": "e1"}, CURATOR)
    gateway.execute("entity.replace", {"identifier": "e1", "payload": {**entity, "source_ids": ["s2"]}}, CURATOR)
    assert gateway.execute("retrieval.search", {"question": "青铜", "entity_id": "e1"}, READER)["candidates"] == []
    gate = gateway.execute("evidence.evaluate", {"entity_id": "e1", "predicate": "material"}, READER)
    assert gate["status"] == "UNKNOWN"
    assert gate["excluded"][0]["reason"] == "entity_source_not_linked"
