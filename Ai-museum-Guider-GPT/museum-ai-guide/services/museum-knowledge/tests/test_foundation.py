from __future__ import annotations

import base64
import io
import json
import os
from uuid import uuid4

import httpx
import pytest
from docx import Document
from fastapi.testclient import TestClient
from museum_knowledge.api import create_app
from museum_knowledge.contracts import ROOT, KnowledgeError, validate
from museum_knowledge.database import make_engine, migrate, rollback_empty
from museum_knowledge.gateway import KnowledgeGateway
from museum_knowledge.ingestion import extract
from museum_knowledge.ragflow import RAGFlowGateway
from museum_tool_gateway.gateway import Principal, ToolError
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
from sqlalchemy import inspect
from sqlalchemy.engine import make_url
from sqlalchemy.schema import CreateSchema, DropSchema

CURATOR = Principal(
    "curator-test", frozenset({"knowledge.read", "knowledge.write", "knowledge.ingest", "knowledge.retrieve"})
)
GUIDE = Principal("guide-test", frozenset({"knowledge.read"}))


@pytest.fixture
def bundle():
    return json.loads((ROOT / "tests/fixtures/knowledge/demo-bundle.json").read_text())


@pytest.fixture
def engine(tmp_path):
    engine = make_engine(f"sqlite:///{tmp_path / 'knowledge.db'}")
    migrate(engine)
    yield engine
    engine.dispose()


@pytest.fixture
def gateway(engine):
    return KnowledgeGateway(engine)


def test_migration_idempotence_rollback_and_persistence(tmp_path, bundle):
    url = f"sqlite:///{tmp_path / 'persist.db'}"
    engine = make_engine(url)
    with pytest.raises(KnowledgeError, match="migration_required"):
        KnowledgeGateway(engine)
    migrate(engine)
    migrate(engine)
    rollback_empty(engine)
    assert "knowledge_source" not in inspect(engine).get_table_names()
    migrate(engine)
    gateway = KnowledgeGateway(engine)
    gateway.execute("source.create", {"payload": bundle["sources"][0]}, CURATOR)
    with pytest.raises(KnowledgeError, match="rollback_requires_empty"):
        rollback_empty(engine)
    engine.dispose()
    reopened = make_engine(url)
    assert (
        KnowledgeGateway(reopened).execute("source.get", {"identifier": "demo-source"}, GUIDE) == bundle["sources"][0]
    )
    reopened.dispose()


def test_bundle_thirty_exhibits_idempotence(gateway, bundle):
    validate("bundle", bundle)
    assert gateway.execute("bundle.import", {"bundle": bundle}, CURATOR) == {"inserted": 72}
    assert gateway.execute("bundle.import", {"bundle": bundle}, CURATOR) == {"inserted": 0}
    assert len(gateway.execute("exhibit.list", {"limit": 50}, GUIDE)) == 30
    result = gateway.execute("pack.current", {"entity_id": "demo-exhibit-01"}, GUIDE)
    assert result["available"] and result["demo"]
    assert result["evidence_status"] == "UNKNOWN"


def test_atomic_bundle_failure(gateway, bundle):
    bundle["packs"][0]["entity_id"] = "missing"
    with pytest.raises(KnowledgeError):
        gateway.execute("bundle.import", {"bundle": bundle}, CURATOR)
    assert gateway.execute("source.list", {}, GUIDE) == []
    assert gateway.execute("entity.list", {}, GUIDE) == []


def test_duplicate_bundle_id_rolls_back(gateway, bundle):
    bundle["entities"].append(bundle["entities"][0])
    with pytest.raises(KnowledgeError, match="duplicate_bundle_id"):
        gateway.execute("bundle.import", {"bundle": bundle}, CURATOR)
    assert gateway.execute("source.list", {}, GUIDE) == []


def test_crud_version_fk_and_alias_replace(gateway, bundle):
    source = bundle["sources"][0]
    gateway.execute("source.create", {"payload": source}, CURATOR)
    entity = bundle["entities"][0]
    gateway.execute("entity.create", {"payload": entity}, CURATOR)
    with pytest.raises(KnowledgeError, match="constraint_conflict"):
        gateway.execute("source.delete", {"identifier": "demo-source"}, CURATOR)
    changed = {**source, "title": "changed"}
    with pytest.raises(KnowledgeError, match="version_must_increase"):
        gateway.execute("source.replace", {"identifier": "demo-source", "payload": changed}, CURATOR)
    changed["version"] = 2
    assert gateway.execute("source.replace", {"identifier": "demo-source", "payload": changed}, CURATOR)["version"] == 2
    replacement = {**entity, "aliases": ["新别名"]}
    gateway.execute("entity.replace", {"identifier": entity["entity_id"], "payload": replacement}, CURATOR)
    assert gateway.execute("alias.resolve", {"label": "样品01"}, GUIDE)["status"] == "unknown"
    assert gateway.execute("alias.resolve", {"label": " 新别名 "}, GUIDE)["entity_ids"] == [entity["entity_id"]]
    gateway.execute("entity.delete", {"identifier": entity["entity_id"]}, CURATOR)
    gateway.execute("source.delete", {"identifier": source["source_id"]}, CURATOR)
    with pytest.raises(KnowledgeError, match="not_found"):
        gateway.execute("source.get", {"identifier": source["source_id"]}, GUIDE)


def test_alias_ambiguity_scoping_and_normalization(gateway, bundle):
    gateway.execute("bundle.import", {"bundle": bundle}, CURATOR)
    assert len(gateway.execute("alias.resolve", {"label": "演示器物"}, GUIDE)["entity_ids"]) == 30
    assert gateway.execute("alias.resolve", {"label": "样品０１"}, GUIDE)["status"] == "resolved"
    assert gateway.execute("alias.resolve", {"label": "样品01", "museum_id": "wrong"}, GUIDE)["status"] == "unknown"


def test_term_alias_collision_rolls_back(gateway, bundle):
    gateway.execute("bundle.import", {"bundle": bundle}, CURATOR)
    duplicate = {**bundle["terms"][0], "term_id": "different", "canonical": "another"}
    with pytest.raises(KnowledgeError, match="constraint_conflict"):
        gateway.execute("term.create", {"payload": duplicate}, CURATOR)
    assert len(gateway.execute("term.list", {}, GUIDE)) == 1
    first = gateway.execute("hotwords.generate", {}, GUIDE)
    assert first == gateway.execute("hotwords.generate", {}, GUIDE)
    assert len({item["normalized"] for item in first}) == len(first)
    assert any(item["text"] == "示例术语" for item in first)


def test_unapproved_pack_or_source_not_selected(gateway, bundle):
    gateway.execute("bundle.import", {"bundle": bundle}, CURATOR)
    rejected = {**bundle["sources"][0], "review_status": "rejected", "version": 2}
    gateway.execute("source.replace", {"identifier": "demo-source", "payload": rejected}, CURATOR)
    assert gateway.execute("pack.current", {"entity_id": "demo-exhibit-01"}, GUIDE)["available"] is False


@pytest.mark.parametrize(
    "operation,args",
    [
        ("source.create", {"payload": {}}),
        ("source.list", {"limit": -1}),
        ("alias.resolve", {"label": "x", "canonical_context": True}),
        ("knowledge.retrieve", {"question": "x", "base_url": "https://other"}),
    ],
)
def test_contract_invalid_operations(gateway, operation, args):
    with pytest.raises(ToolError):
        gateway.execute(operation, args, CURATOR)


def test_readonly_deny_write_ingest_and_raw_tools(gateway, bundle):
    with pytest.raises(ToolError, match="not_allowed"):
        gateway.execute("source.create", {"payload": bundle["sources"][0]}, GUIDE)
    with pytest.raises(ToolError, match="unknown_tool"):
        gateway.execute("raw.sql", {"query": "DROP TABLE knowledge_source"}, CURATOR)
    assert gateway.execute("source.list", {}, GUIDE) == []


def docx_bytes():
    doc = Document()
    doc.add_paragraph("First paragraph")
    table = doc.add_table(rows=1, cols=2)
    table.cell(0, 0).text = "Label"
    table.cell(0, 1).text = "Value"
    doc.add_paragraph("Last paragraph")
    stream = io.BytesIO()
    doc.save(stream)
    return stream.getvalue()


def pdf_bytes(text=True):
    writer = PdfWriter()
    page = writer.add_blank_page(width=300, height=300)
    if text:
        font = DictionaryObject(
            {
                NameObject("/Type"): NameObject("/Font"),
                NameObject("/Subtype"): NameObject("/Type1"),
                NameObject("/BaseFont"): NameObject("/Helvetica"),
            }
        )
        page[NameObject("/Resources")] = DictionaryObject(
            {NameObject("/Font"): DictionaryObject({NameObject("/F1"): font})}
        )
        stream = DecodedStreamObject()
        stream.set_data(b"BT /F1 12 Tf 20 200 Td (Demo source text) Tj ET")
        page[NameObject("/Contents")] = stream
    result = io.BytesIO()
    writer.write(result)
    return result.getvalue()


def test_docx_order_provenance_and_idempotent_ingest(gateway, bundle):
    gateway.execute("source.create", {"payload": bundle["sources"][0]}, CURATOR)
    payload = {
        "source_id": "demo-source",
        "filename": "example.docx",
        "content_base64": base64.b64encode(docx_bytes()).decode(),
    }
    assert gateway.execute("document.ingest", payload, CURATOR)["inserted"] == 3
    assert gateway.execute("document.ingest", payload, CURATOR)["inserted"] == 0
    chunks = gateway.execute("source.chunks", {"source_id": "demo-source"}, GUIDE)
    assert [item["text"] for item in chunks] == ["First paragraph", "Label | Value", "Last paragraph"]
    assert all(item["source_id"] == "demo-source" and len(item["digest"]) == 64 for item in chunks)


def test_pdf_text_and_scan_requires_ocr():
    result = extract("demo", "test.pdf", pdf_bytes())
    assert result[0]["text"] == "Demo source text"
    assert result[0]["locator"].startswith("page:0001")
    with pytest.raises(KnowledgeError, match="ocr_required"):
        extract("demo", "scan.pdf", pdf_bytes(False))


@pytest.mark.parametrize("filename,data", [("bad.docx", b"bad"), ("bad.pdf", b"bad"), ("bad.exe", b"bad")])
def test_invalid_ingestion(filename, data):
    with pytest.raises(KnowledgeError):
        extract("demo", filename, data)


def test_api_auth_and_business_errors(engine, bundle):
    with TestClient(create_app(engine, "test-write", "test-read")) as client:
        assert client.post("/v1/tools/source.list", json={}).status_code == 401
        assert (
            client.post("/v1/tools/source.list", json={}, headers={"Authorization": "Bearer wrong"}).status_code == 401
        )
        read = {"Authorization": "Bearer test-read"}
        write = {"Authorization": "Bearer test-write"}
        assert client.post("/v1/tools/bundle.import", json={"bundle": bundle}, headers=read).status_code == 403
        assert client.post("/v1/tools/bundle.import", json={"bundle": bundle}, headers=write).status_code == 200
        assert len(client.post("/v1/tools/exhibit.list", json={"limit": 50}, headers=read).json()["data"]) == 30
        assert client.post("/v1/tools/source.get", json={"identifier": "missing"}, headers=read).status_code == 404
        assert client.post("/v1/tools/knowledge.retrieve", json={"question": "x"}, headers=read).status_code == 503
        assert client.post("/v1/tools/source.list", json={"limit": 0}, headers=read).status_code == 422


def test_ragflow_http_contract_and_unknown_evidence():
    def respond(request):
        assert request.url.path == "/api/v1/retrieval"
        assert request.headers["Authorization"] == "Bearer test-rag-key"
        assert json.loads(request.content) == {
            "question": "what",
            "dataset_ids": ["dataset"],
            "page": 1,
            "page_size": 5,
            "include_knowledge_compilation": False,
        }
        return httpx.Response(
            200,
            json={
                "code": 0,
                "data": {
                    "chunks": [
                        {
                            "id": "c",
                            "content": "candidate",
                            "document_id": "doc",
                            "dataset_id": "dataset",
                            "similarity": 0.8,
                        }
                    ]
                },
            },
        )

    gateway = RAGFlowGateway("http://ragflow.test", "test-rag-key", ["dataset"], transport=httpx.MockTransport(respond))
    try:
        result = gateway.search("what")
        assert result["evidence_status"] == "UNKNOWN"
        assert result["candidates"][0]["document_id"] == "doc"
    finally:
        gateway.close()


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(401),
        httpx.Response(200, json={"code": 102}),
        httpx.Response(200, json={"code": 0, "data": {"chunks": [{"id": "c"}]}}),
        httpx.Response(200, content="not json"),
    ],
)
def test_ragflow_failures_are_not_answers(response):
    gateway = RAGFlowGateway(
        "http://ragflow.test", "test-key", ["dataset"], transport=httpx.MockTransport(lambda _: response)
    )
    try:
        with pytest.raises(KnowledgeError):
            gateway.search("what")
    finally:
        gateway.close()


def test_ragflow_timeout():
    def timeout(request):
        raise httpx.ReadTimeout("timed out", request=request)

    gateway = RAGFlowGateway("http://ragflow.test", "test-key", ["dataset"], transport=httpx.MockTransport(timeout))
    try:
        with pytest.raises(KnowledgeError, match="ragflow_timeout"):
            gateway.search("what")
    finally:
        gateway.close()


@pytest.mark.skipif(not os.getenv("KNOWLEDGE_TEST_POSTGRES_URL"), reason="Isolated PostgreSQL not configured")
def test_postgresql_migrations_and_crud(bundle):
    url = os.environ["KNOWLEDGE_TEST_POSTGRES_URL"]
    schema = "ac021_" + uuid4().hex
    admin = make_engine(url)
    with admin.begin() as connection:
        connection.execute(CreateSchema(schema))
    scoped_url = make_url(url).update_query_dict({"options": f"-csearch_path={schema}"})
    engine = make_engine(scoped_url.render_as_string(hide_password=False))
    try:
        migrate(engine)
        migrate(engine)
        rollback_empty(engine)
        migrate(engine)
        gateway = KnowledgeGateway(engine)
        assert gateway.execute("bundle.import", {"bundle": bundle}, CURATOR)["inserted"] == 72
        assert len(gateway.execute("exhibit.list", {"limit": 50}, GUIDE)) == 30
        assert gateway.execute("alias.resolve", {"label": "样品01"}, GUIDE)["status"] == "resolved"
        with pytest.raises(KnowledgeError, match="constraint_conflict"):
            gateway.execute("source.delete", {"identifier": "demo-source"}, CURATOR)
        with pytest.raises(KnowledgeError, match="rollback_requires_empty"):
            rollback_empty(engine)
        # Exercise the additive v2 provenance tables on real PostgreSQL too.
        curator = Principal("postgres-curator", CURATOR.permissions | {"evidence.curate"})
        gateway.execute(
            "document.ingest",
            {
                "source_id": "demo-source",
                "filename": "pg.docx",
                "content_base64": base64.b64encode(docx_bytes()).decode(),
            },
            curator,
        )
        record = gateway.execute("source.chunks", {"source_id": "demo-source"}, curator)[0]
        gateway.execute("chunk.bind", {"chunk_id": record["chunk_id"], "entity_ids": ["demo-exhibit-01"]}, curator)
        gateway.execute(
            "assertion.create",
            {
                "payload": {
                    "assertion_id": "pg-assertion",
                    "entity_id": "demo-exhibit-01",
                    "predicate": "function",
                    "value": record["text"],
                    "source_id": "demo-source",
                    "source_version": 1,
                    "chunk_id": record["chunk_id"],
                    "quote": record["text"],
                    "relation": "direct",
                    "review_status": "approved",
                }
            },
            curator,
        )
        assert (
            gateway.execute("evidence.evaluate", {"entity_id": "demo-exhibit-01", "predicate": "function"}, curator)[
                "status"
            ]
            == "UNKNOWN"
        )
    finally:
        engine.dispose()
        with admin.begin() as connection:
            connection.execute(DropSchema(schema, cascade=True))
        admin.dispose()


def test_exhibit_type_and_inventory_integrity(gateway, bundle):
    gateway.execute("source.create", {"payload": bundle["sources"][0]}, CURATOR)
    entity = {**bundle["entities"][0], "entity_type": "person"}
    gateway.execute("entity.create", {"payload": entity}, CURATOR)
    with pytest.raises(KnowledgeError, match="exhibit_requires_exhibit_entity"):
        gateway.execute("exhibit.create", {"payload": bundle["exhibits"][0]}, CURATOR)
    with pytest.raises(KnowledgeError, match="entity_type_immutable"):
        gateway.execute(
            "entity.replace", {"identifier": entity["entity_id"], "payload": bundle["entities"][0]}, CURATOR
        )
    gateway.execute("entity.delete", {"identifier": entity["entity_id"]}, CURATOR)
    gateway.execute("entity.create", {"payload": bundle["entities"][0]}, CURATOR)
    gateway.execute("entity.create", {"payload": bundle["entities"][1]}, CURATOR)
    gateway.execute("exhibit.create", {"payload": bundle["exhibits"][0]}, CURATOR)
    duplicate_inventory = {**bundle["exhibits"][1], "inventory_number": bundle["exhibits"][0]["inventory_number"]}
    with pytest.raises(KnowledgeError, match="constraint_conflict"):
        gateway.execute("exhibit.create", {"payload": duplicate_inventory}, CURATOR)


def test_pack_version_selection_and_asr_alias_hotwords(gateway, bundle):
    gateway.execute("bundle.import", {"bundle": bundle}, CURATOR)
    updated = {**bundle["packs"][0], "pack_id": "second-version", "version": 2, "asr_aliases": ["独有热词"]}
    gateway.execute("knowledge-pack.create", {"payload": updated}, CURATOR)
    result = gateway.execute("pack.current", {"entity_id": "demo-exhibit-01"}, GUIDE)
    assert result["pack"]["version"] == 2
    hotwords = gateway.execute("hotwords.generate", {}, GUIDE)
    assert any(item["text"] == "独有热词" for item in hotwords)
    assert any(item.get("pronunciation") == "yǎn shì shù yǔ" for item in hotwords)
    updated = {**updated, "version": 3, "review_status": "draft"}
    gateway.execute("knowledge-pack.replace", {"identifier": "second-version", "payload": updated}, CURATOR)
    assert gateway.execute("pack.current", {"entity_id": "demo-exhibit-01"}, GUIDE)["pack"]["version"] == 1


def test_bad_term_replacement_preserves_previous(gateway, bundle):
    gateway.execute("bundle.import", {"bundle": bundle}, CURATOR)
    second = {**bundle["terms"][0], "term_id": "another", "canonical": "唯一词", "aliases": ["唯一别名"]}
    gateway.execute("term.create", {"payload": second}, CURATOR)
    collision = {**second, "aliases": ["示例术语"]}
    with pytest.raises(KnowledgeError, match="constraint_conflict"):
        gateway.execute("term.replace", {"identifier": "another", "payload": collision}, CURATOR)
    assert gateway.execute("term.get", {"identifier": "another"}, GUIDE) == second
    assert any(item["text"] == "唯一别名" for item in gateway.execute("hotwords.generate", {}, GUIDE))


def test_missing_source_and_mismatched_ids(gateway, bundle):
    with pytest.raises(KnowledgeError, match="not_found"):
        gateway.execute("entity.create", {"payload": bundle["entities"][0]}, CURATOR)
    gateway.execute("source.create", {"payload": bundle["sources"][0]}, CURATOR)
    with pytest.raises(KnowledgeError, match="identifier_mismatch"):
        gateway.execute("source.replace", {"identifier": "another-id", "payload": bundle["sources"][0]}, CURATOR)


def test_ragflow_scope_mismatch_rejected():
    transport = httpx.MockTransport(
        lambda _: httpx.Response(
            200,
            json={
                "code": 0,
                "data": {
                    "chunks": [
                        {
                            "id": "c",
                            "content": "unrelated",
                            "document_id": "d",
                            "dataset_id": "other",
                            "similarity": 0.9,
                        }
                    ]
                },
            },
        )
    )
    gateway = RAGFlowGateway("http://ragflow.test", "test-key", ["dataset"], transport=transport)
    try:
        with pytest.raises(KnowledgeError, match="ragflow_invalid_chunk"):
            gateway.search("what")
    finally:
        gateway.close()


def test_ingest_permissions_and_invalid_base64(gateway, bundle):
    payload = {"source_id": "demo-source", "filename": "doc.docx", "content_base64": "!bad!"}
    with pytest.raises(ToolError, match="not_allowed"):
        gateway.execute("document.ingest", payload, GUIDE)
    gateway.execute("source.create", {"payload": bundle["sources"][0]}, CURATOR)
    with pytest.raises(KnowledgeError, match="invalid_base64"):
        gateway.execute("document.ingest", payload, CURATOR)
    assert gateway.execute("source.chunks", {"source_id": "demo-source"}, GUIDE) == []
